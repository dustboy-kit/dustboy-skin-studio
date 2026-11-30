# NC28 skin host: WAMR (fast interpreter, instruction metering) + the host library + desktop tools.
#   cmake -S host -B build/host -G Ninja && cmake --build build/host
# WAMR is pinned to WAMR-2.4.6 and cloned outside the repo (see tests/run.sh).
cmake_minimum_required(VERSION 3.14)
project(nc28_skin_host C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if(NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif()

set(WAMR_ROOT_DIR "/opt/tmp/nc28-skin-deps/wamr" CACHE PATH "WAMR checkout (tag WAMR-2.4.6)")
set(STB_DIR "/opt/tmp/nc28-skin-deps/stb" CACHE PATH "stb single headers (stb_image_write.h)")
set(SKIN_SDK_DIR "${CMAKE_CURRENT_SOURCE_DIR}/../sdk")
option(NC28_SANITIZE "build the host with ASan + UBSan" OFF)

# ASan on everything (WAMR included: a bad module must not make the loader read out of bounds);
# UBSan on our code only - WAMR does deliberate unaligned loads/stores on CPUs that allow them.
if(NC28_SANITIZE)
  add_compile_options(-fsanitize=address -fno-omit-frame-pointer -g)
  add_link_options(-fsanitize=address,undefined)
  set(NC28_UBSAN -fsanitize=undefined)
endif()

# ---- WAMR: what an untrusted skin needs, nothing more
string(TOLOWER "${CMAKE_HOST_SYSTEM_NAME}" WAMR_BUILD_PLATFORM)
if(CMAKE_SYSTEM_PROCESSOR MATCHES "arm64|aarch64")
  set(WAMR_BUILD_TARGET "AARCH64")
else()
  set(WAMR_BUILD_TARGET "X86_64")
endif()
set(WAMR_BUILD_INTERP 1)
set(WAMR_BUILD_FAST_INTERP 1)
set(WAMR_BUILD_AOT 0)
set(WAMR_BUILD_JIT 0)
set(WAMR_BUILD_FAST_JIT 0)
set(WAMR_BUILD_LIBC_BUILTIN 0)        # a skin has no imports, so no libc for it
set(WAMR_BUILD_LIBC_WASI 0)
set(WAMR_BUILD_MULTI_MODULE 0)
set(WAMR_BUILD_THREAD_MGR 1)          # lets the watchdog thread stop a running call (wasm_runtime_terminate)
set(WAMR_BUILD_LIB_PTHREAD 0)
set(WAMR_BUILD_SHARED_MEMORY 0)
set(WAMR_BUILD_BULK_MEMORY 1)          # emscripten emits memory.copy / memory.fill
set(WAMR_BUILD_REF_TYPES 1)
set(WAMR_BUILD_SIMD 0)
set(WAMR_BUILD_INSTRUCTION_METERING 1) # the call budget: an infinite loop stops at the limit
set(WAMR_DISABLE_HW_BOUND_CHECK 1)     # software bounds checks, same behaviour as on the ESP32
set(WAMR_DISABLE_STACK_HW_BOUND_CHECK 1)
include(${WAMR_ROOT_DIR}/build-scripts/runtime_lib.cmake)
add_library(vmlib STATIC ${WAMR_RUNTIME_LIB_SOURCE})

# ---- the host library (portable: this is what the firmware will link)
add_library(nc28_skin_host STATIC nc28_skin_host.cpp)
target_include_directories(nc28_skin_host PUBLIC ${CMAKE_CURRENT_SOURCE_DIR} ${SKIN_SDK_DIR} ${WAMR_ROOT_DIR}/core/iwasm/include)
target_link_libraries(nc28_skin_host PUBLIC vmlib)
target_compile_options(nc28_skin_host PRIVATE -Wall -Wextra ${NC28_UBSAN})
find_package(Threads REQUIRED)
target_link_libraries(nc28_skin_host PUBLIC Threads::Threads)

# ---- desktop tools
add_executable(nc28-render nc28_render.cpp presets.cpp)
target_include_directories(nc28-render PRIVATE ${STB_DIR})
target_link_libraries(nc28-render PRIVATE nc28_skin_host m)
target_compile_options(nc28-render PRIVATE ${NC28_UBSAN})

add_executable(nc28-skintest nc28_skintest.cpp presets.cpp)
target_link_libraries(nc28-skintest PRIVATE nc28_skin_host m)
target_compile_options(nc28-skintest PRIVATE ${NC28_UBSAN})
