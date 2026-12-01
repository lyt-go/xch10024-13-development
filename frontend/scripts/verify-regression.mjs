// 回归验证：原有 18 个模块的登记、动作流转、复核模块无关联申请时的旧行为不受影响。
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pr-reg-')), 'bundle.mjs')

await build({
  entryPoints: [path.join(here, 'regression-entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: out,
  alias: { '@': path.join(root, 'src') },
})

const backing = new Map()
const shim = {
  getItem: (key) => (backing.has(key) ? backing.get(key) : null),
  setItem: (key, value) => backing.set(key, String(value)),
  removeItem: (key) => backing.delete(key),
  clear: () => backing.clear(),
}
globalThis.localStorage = shim
globalThis.window = { localStorage: shim }

const svc = await import(path.resolve(out))
let failures = 0
const check = (name, cond, detail = '') => {
  console.log(cond ? `  ✔ ${name}` : `  [FAIL] ${name} ${detail}`)
  if (!cond) failures += 1
}

console.log('回归 1：通用模块登记与流转')
const created = svc.createEntry('photo', { 拍摄对象: '临时照片', 拍摄时刻: '2026-12-01', 来源设备: '设备X', 拍摄地点: '北坡' })
check('新字段下照片登记成功', created.ok, created.message)
const newPhoto = svc.listEntries('photo').items.find((r) => r['拍摄对象'] === '临时照片')
check('新照片带拍摄地点字段', newPhoto && newPhoto['拍摄地点'] === '北坡')
const confirmed = svc.runAction('photo', Number(newPhoto.id), '确认照片')
check('确认照片动作可用', confirmed.ok, confirmed.message)
const missing = svc.createEntry('photo', { 拍摄对象: '' })
check('必填校验仍生效', missing.ok === false)

console.log('回归 2：visit 行内批量动作被引导到面板而非报错流转')
const visit = svc.listEntries('visit').items[0]
const guided = svc.runAction('visit', Number(visit.id), '批量接收照片')
check('批量动作返回引导提示', guided.ok === false && guided.message.includes('专属操作面板'))

console.log('回归 3：无关联申请的普通复核单走旧流程')
const plain = svc.createEntry('review', { 记录编号: 'REVI-TEST', 复核人员: '张三', 修订说明: '常规复核' })
check('普通复核单可登记', plain.ok, plain.message)
const plainRow = svc.listEntries('review').items.find((r) => r['记录编号'] === 'REVI-TEST')
const plainDone = svc.runAction('review', Number(plainRow.id), '完成复核')
check('无关联申请时完成复核仍按通用流转', plainDone.ok, plainDone.message)
check('复核单已确认', svc.listEntries('review').items.find((r) => r.id === plainRow.id).status === '已确认')

console.log('回归 4：导出仍包含新字段')
const csv = svc.exportEntries('photo')
check('照片导出含拍摄地点与签入复核单列', csv.content.includes('拍摄地点') && csv.content.includes('签入复核单'))
const reviewCsv = svc.exportEntries('review')
check('复核导出含关联申请号与采用照片列', reviewCsv.content.includes('关联申请号') && reviewCsv.content.includes('采用照片'))

console.log('回归 5：overview 统计不崩')
const overview = svc.loadOverview()
check('概览模块数仍为 18', overview.modules.length === 18)
check('概览可统计新增的照片行', overview.modules.find((m) => m.name === '照片索引').created >= 4)

if (failures) {
  console.error(`\n${failures} 项回归失败`)
  process.exit(1)
}
console.log('\n回归全部通过')
