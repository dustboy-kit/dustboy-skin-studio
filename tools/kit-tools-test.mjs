#!/usr/bin/env node
// Checks the kit_* tools without a page: every template renders and makes an oled.yaml with no missing
// glyphs, the yaml carries the design's text, and good / bad air draw different pictures. Exit 0 = ok.
//   node tools/kit-tools-test.mjs
import { kitTool } from './kit-tools.mjs';

const fail = (why) => { console.error(`FAIL ${why}`); process.exit(1); };
const { templates } = await kitTool('kit_templates', {});
if (templates.length < 2) fail('no templates');
for (const { id } of templates) {
  const { yaml, problems } = await kitTool('kit_yaml', { template: id });
  if (!yaml.includes('display:') && !yaml.includes('lambda')) fail(`${id}: no display lambda in the yaml`);
  if (problems.length) fail(`${id}: ${problems.join('; ')}`);
  const { png } = await kitTool('kit_preview', { template: id });
  if (png.subarray(1, 4).toString() !== 'PNG') fail(`${id}: preview is not a PNG`);
}
const { design } = await kitTool('kit_design', { template: 'traffic' });
design.pages[0].widgets.find((w) => w.text === 'PLAY OUT?').text = 'GO OUTSIDE?';
if (!(await kitTool('kit_yaml', { design })).yaml.includes('GO OUTSIDE?')) fail('an edited design did not reach the yaml');
const good = (await kitTool('kit_preview', { template: 'face', air: 'good' })).png;
const bad = (await kitTool('kit_preview', { template: 'face', air: 'bad' })).png;
if (good.equals(bad)) fail('good and bad air drew the same face');
console.log(`ok: ${templates.length} templates render and make an oled.yaml; edits reach the yaml; the face follows the air`);
