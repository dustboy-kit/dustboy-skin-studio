// Wake words: installing a model (download or upload), its checks, saving it (see wakeword.cpp).
#include "skin_component.h"

#ifdef USE_NC28_WAKEWORD
#include "skin_util.h"
#include "wakeword_util.h"

#include "esphome/core/application.h"
#include "esphome/core/hal.h"
#include "esphome/core/helpers.h"
#include "esphome/core/log.h"

#include "esp_heap_caps.h"
#include "esp_partition.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "mbedtls/sha256.h"

#include <tensorflow/lite/micro/micro_allocator.h>
#include <tensorflow/lite/micro/micro_interpreter.h>
#include <tensorflow/lite/micro/micro_mutable_op_resolver.h>
#include <tensorflow/lite/micro/micro_resource_variable.h>
#include <tensorflow/lite/schema/schema_generated.h>

namespace esphome {
namespace nc28_skin {

static const char *const TAG = "nc28_wakeword";
using micro_wake_word::ModelData;

// Load the model in a test interpreter exactly the way ESPHome's StreamingModel::load_model_ does (same 20
// layers, same input/output checks), then run it once on silence. "" = it will load in the engine.
static std::string probe_(const uint8_t *p, size_t n, size_t arena_size) {
  flatbuffers::Verifier v(p, n);
  if (!tflite::VerifyModelBuffer(v)) return "not a TFLite model, or the file is damaged";
  const tflite::Model *m = tflite::GetModel(p);
  if (m->version() != TFLITE_SCHEMA_VERSION) return "TFLite schema version not supported";
  auto ops = std::make_unique<tflite::MicroMutableOpResolver<20>>();
  // the list in esphome/components/micro_wake_word/streaming_model.cpp (register_streaming_ops_)
  if (ops->AddCallOnce() != kTfLiteOk || ops->AddVarHandle() != kTfLiteOk || ops->AddReshape() != kTfLiteOk ||
      ops->AddReadVariable() != kTfLiteOk || ops->AddStridedSlice() != kTfLiteOk || ops->AddConcatenation() != kTfLiteOk ||
      ops->AddAssignVariable() != kTfLiteOk || ops->AddConv2D() != kTfLiteOk || ops->AddMul() != kTfLiteOk ||
      ops->AddAdd() != kTfLiteOk || ops->AddMean() != kTfLiteOk || ops->AddFullyConnected() != kTfLiteOk ||
      ops->AddLogistic() != kTfLiteOk || ops->AddQuantize() != kTfLiteOk || ops->AddDepthwiseConv2D() != kTfLiteOk ||
      ops->AddAveragePool2D() != kTfLiteOk || ops->AddMaxPool2D() != kTfLiteOk || ops->AddPad() != kTfLiteOk ||
      ops->AddPack() != kTfLiteOk || ops->AddSplitV() != kTfLiteOk)
    return "could not prepare the test";
  uint8_t *var = (uint8_t *) heap_caps_malloc(micro_wake_word::STREAMING_MODEL_VARIABLE_ARENA_SIZE, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  uint8_t *arena = (uint8_t *) heap_caps_aligned_alloc(16, arena_size, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);
  std::string why;
  if (!var || !arena) why = "no memory to test the model";
  else {
    tflite::MicroAllocator *ma = tflite::MicroAllocator::Create(var, micro_wake_word::STREAMING_MODEL_VARIABLE_ARENA_SIZE);
    tflite::MicroResourceVariables *mrv = ma ? tflite::MicroResourceVariables::Create(ma, 20) : nullptr;
    if (!mrv) why = "no memory to test the model";
    else {
      tflite::MicroInterpreter in(m, *ops, arena, arena_size, mrv);
      if (in.AllocateTensors() != kTfLiteOk) why = "the model needs layers or more memory than this board's wake word engine has";
      else {
        TfLiteTensor *input = in.input(0), *output = in.output(0);
        if (!input || input->dims->size != 3 || input->dims->data[0] != 1 || input->dims->data[2] != micro_wake_word::PREPROCESSOR_FEATURE_SIZE ||
            input->type != kTfLiteInt8)
          why = "not a micro_wake_word model (input is not 1 x n x 40 int8)";
        else if (!output || output->dims->size != 2 || output->dims->data[0] != 1 || output->dims->data[1] != 1 || output->type != kTfLiteUInt8)
          why = "not a micro_wake_word model (output is not 1 x 1 uint8)";
        else {
          memset(input->data.int8, 0, input->bytes);
          if (in.Invoke() != kTfLiteOk) why = "the model failed its test run";
        }
      }
    }
  }
  if (var) heap_caps_free(var);
  if (arena) heap_caps_free(arena);
  return why;
}

// ------------------------------------------------------------------ install: download or upload -> checks -> flash
std::string Nc28Skin::ww_start_install_(const WwInfo &info, const std::string &url, const std::string &sha, const uint8_t *upload,
                                        size_t upload_len) {
  if (!mww_) return "this firmware has no wake word engine";
  if (!name_ok_(info.name)) return "name must be 1-31 of a-z 0-9 _ -";
  if (info.step != mww_->get_features_step_size())
    return "the model listens in " + std::to_string(info.step) + " ms steps, this board in " + std::to_string(mww_->get_features_step_size()) + " ms";
  if (ww_builtin_ && info.name == ww_builtin_->get_id()) return "that name is the built-in wake word's";
  if (!url.empty() && fetching_) return "a design is downloading: try again in a moment";
  if (ww_busy_.exchange(true)) return "a wake word is already being installed";
  {
    std::lock_guard<std::mutex> lk(ww_mx_);
    ww_job_info_ = info;
    ww_job_url_ = url;
    ww_job_sha_ = sha;
    ww_job_state_ = url.empty() ? "checking" : "downloading";
    ww_job_reason_.clear();
    ww_job_bytes_ = ww_job_ms_ = 0;
    ww_job_upload_.clear();
    if (upload && !ww_job_upload_.assign(upload, upload_len)) {
      ww_job_state_ = "failed";
      ww_job_reason_ = "no memory for the upload";
      ww_busy_ = false;
      return ww_job_reason_;
    }
  }
  if (xTaskCreate([](void *arg) { static_cast<Nc28Skin *>(arg)->ww_install_run_(); vTaskDelete(nullptr); }, "ww_install", 12288, this, 1,
                  nullptr) != pdPASS) {
    std::lock_guard<std::mutex> lk(ww_mx_);
    ww_job_state_ = "failed";
    ww_job_reason_ = "no memory for the install task";
    ww_busy_ = false;
    return ww_job_reason_;
  }
  ESP_LOGI(TAG, "installing wake word \"%s\" from %s", info.word.c_str(), url.empty() ? "an upload" : url.c_str());
  return "";
}

void Nc28Skin::ww_install_run_() {
  WwInfo info;
  std::string url, sha, why;
  Buf file;
  size_t got = 0;
  {
    std::lock_guard<std::mutex> lk(ww_mx_);
    info = ww_job_info_;
    url = ww_job_url_;
    sha = ww_job_sha_;
    if (url.empty() && ww_job_upload_.n) {   // take the upload (the buffer moves, nothing is copied)
      file.p = ww_job_upload_.p;
      file.n = ww_job_upload_.n;
      ww_job_upload_.p = nullptr;
      ww_job_upload_.n = 0;
      got = file.n;
    }
  }
  uint32_t t0 = millis();
  auto step = [&](const char *st) { std::lock_guard<std::mutex> lk(ww_mx_); ww_job_state_ = st; ww_job_bytes_ = (uint32_t) got; };
  if (!url.empty()) why = https_get_(url, file, got, WW_MAX);
  else if (!got) why = "the upload was empty";
  if (why.empty() && got > WW_MAX) why = "model larger than 256 KB";
  step("checking");
  if (why.empty()) {
    uint8_t h[32];
    char hex[65];
    mbedtls_sha256(file.p, got, h, 0);
    for (int i = 0; i < 32; i++) snprintf(hex + i * 2, 3, "%02x", h[i]);
    if (!sha.empty() && sha != hex) why = "sha256 does not match the list: not installed";
    if (sha.empty()) sha = hex;
  }
  if (why.empty()) why = probe_(file.p, got, info.arena);
  // save: header sector first (invalid until the end), a pause between sectors so the wake word engine and
  // its 120 ms microphone buffer keep up (see store_write_ in skin_component.cpp)
  if (why.empty()) {
    step("saving");
    const esp_partition_t *p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_ANY, "skin");
    if (!p || p->size < WW_DATA_OFF + WW_MAX) why = "no \"skin\" partition (the board needs one USB flash)";
    else if (esp_partition_erase_range(p, WW_OFF, 4096) != ESP_OK) why = "could not save (flash)";
    else {
      for (size_t off = 0; why.empty() && off < got; off += 4096) {
        size_t chunk = std::min<size_t>(4096, got - off);
        if (esp_partition_erase_range(p, WW_DATA_OFF + off, 4096) != ESP_OK || esp_partition_write(p, WW_DATA_OFF + off, file.p + off, chunk) != ESP_OK)
          why = "could not save (flash)";
        vTaskDelay(pdMS_TO_TICKS(100));
      }
      if (why.empty()) {
        WwHeader hd{};
        hd.magic = WW_MAGIC;
        hd.len = (uint32_t) got;
        hd.crc = crc32_(file.p, got);
        hd.arena = info.arena;
        hd.cutoff = info.cutoff;
        hd.window = info.window;
        hd.step = info.step;
        copy_str_(hd.name, sizeof(hd.name), info.name);
        copy_str_(hd.title, sizeof(hd.title), info.title);
        copy_str_(hd.word, sizeof(hd.word), info.word);
        copy_str_(hd.source, sizeof(hd.source), info.source);
        if (esp_partition_write(p, WW_OFF, &hd, sizeof(hd)) != ESP_OK) why = "could not save (flash)";
      }
    }
  }
  // hand it to the main loop, which starts listening for it and answers the job
  std::shared_ptr<ModelData> data;
  if (why.empty()) {
    data = std::make_shared<ModelData>();
    if (!data->allocate(got)) why = "no memory for the wake word";
    else {
      memcpy(data->get_write_pointer(), file.p, got);
      if (!data->validate_and_mark_ready()) why = "not a TFLite model";
    }
  }
  file.clear();
  {
    std::lock_guard<std::mutex> lk(ww_mx_);
    ww_job_bytes_ = (uint32_t) got;
    ww_job_ms_ = millis() - t0;
    if (why.empty()) {
      ww_job_state_ = "starting";
      ww_ready_ = data;
      ww_ready_info_ = info;
      ww_ready_new_ = true;
      ww_retries_ = 0;
      ww_retry_at_ = 0;
    } else {
      ww_job_state_ = "failed";
      ww_job_reason_ = why;
    }
  }
  ESP_LOGI(TAG, "wake word \"%s\": %s", info.word.c_str(), why.empty() ? "checked and saved, starting" : why.c_str());
  if (!why.empty()) ww_busy_ = false;   // otherwise the main loop clears it once the model is in use
}

}  // namespace nc28_skin
}  // namespace esphome

#endif  // USE_NC28_WAKEWORD
