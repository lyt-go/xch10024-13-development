// 端到端验证：用 esbuild 把 TS 源码打成单文件，在 Node 里垫一个 localStorage，
// 按题述北坡 P1/P2/P3 的完整叙事逐段断言。运行：node scripts/verify-photo-receive.mjs
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pr-verify-')), 'bundle.mjs')

await build({
  entryPoints: [path.join(here, 'verify-entry.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: out,
  alias: { '@': path.join(root, 'src') },
})

// 最小 localStorage 垫片，行为对齐浏览器：按源（这里即全局）持久化字符串。
const backing = new Map()
const localStorageShim = {
  getItem: (key) => (backing.has(key) ? backing.get(key) : null),
  setItem: (key, value) => backing.set(key, String(value)),
  removeItem: (key) => backing.delete(key),
  clear: () => backing.clear(),
}
// 存储层以 typeof window 判断运行环境，垫上 window 才能走到真实 localStorage 持久化分支。
globalThis.localStorage = localStorageShim
globalThis.window = { localStorage: localStorageShim }

const svc = await import(path.resolve(out))

let failures = 0
function check(name, condition, detail = '') {
  if (condition) {
    console.log(`  ✔ ${name}`)
  } else {
    failures += 1
    console.error(`  [FAIL] ${name} ${detail}`)
  }
}

function photoRow(no) {
  return svc.listRows('photo').find((row) => row['登记编号'] === no)
}
function reviewRowByCode(code) {
  return svc.listRows('review').find((row) => row['记录编号'] === code)
}

console.log('场景 0：种子数据就位')
check('北坡到访 VISI-2001 存在', svc.listRows('visit').some((r) => r['登记编号'] === 'VISI-2001'))
check('P1/P2/P3 照片索引齐备', ['PHOT-1001', 'PHOT-1002', 'PHOT-1003'].every((no) => photoRow(no)))
check('P2 已被另一窗口签入 REVI-1002', photoRow('PHOT-1002')['签入复核单'] === 'REVI-1002')
check('P3 拍摄地点为南坡', photoRow('PHOT-1003')['拍摄地点'] === '南坡')
check('P1 拍摄地点为北坡且未签入', photoRow('PHOT-1001')['拍摄地点'] === '北坡' && !photoRow('PHOT-1001')['签入复核单'])

console.log('场景 1：整组送交 P1/P2/P3，发送页写完 P1 即关闭（中断处理数=1）')
const first = svc.submitPhotoReceive(
  { 到访编号: 'VISI-2001', 照片编号列表: ['PHOT-1001', 'PHOT-1002', 'PHOT-1003'], 中断处理数: 1 },
)
check('送交返回成功并给出申请号', first.ok && /^PRCV-\d{4}$/.test(first.申请号), first.message)
check('申请处于中断态', first.已中断 === true && first.状态 === '送交中', first.message)
const appNo = first.申请号
let detail = svc.getPhotoReceive(appNo)
check('共 3 条逐张明细', detail.items.length === 3)
check('P1 已采用', detail.items.find((i) => i.照片编号 === 'PHOT-1001')['处理结果'] === '已采用')
check('P1 已盖签入章（指向本申请复核单）', photoRow('PHOT-1001')['签入复核单'] === detail.application.复核单编号)
check('P2/P3 仍是待处理', detail.items.filter((i) => i.处理结果 === '待处理').length === 2)

console.log('场景 2：逐张结果已独立落盘（模拟页面关闭后数据仍在）')
const persistedApps = JSON.parse(backing.get(svc.PHOTO_RECEIVE_STORAGE_KEY))
const persistedItems = JSON.parse(backing.get(svc.PHOTO_RECEIVE_ITEM_STORAGE_KEY))
check('申请已写入 localStorage', persistedApps.some((a) => a.申请号 === appNo))
check('P1 采用结果已写入 localStorage', persistedItems.some((i) => i.申请号 === appNo && i.照片编号 === 'PHOT-1001' && i.处理结果 === '已采用'))
check('待处理明细也已落盘，可继续办', persistedItems.filter((i) => i.申请号 === appNo && i.处理结果 === '待处理').length === 2)

console.log('场景 3：另一页面打开复核单办理完成 → 照片未送全，冲突办不了，原单保留')
const northReview = reviewRowByCode(detail.application.复核单编号)
const blocked = svc.completeReview(northReview.id)
check('复核被拒绝', blocked.ok === false && blocked.code === 'STILL_SENDING', blocked.message)
check('复核单仍是待确认（原单保留）', reviewRowByCode(northReview['记录编号']).status === '待确认')
check('申请仍是送交中', svc.getPhotoReceive(appNo).application.状态 === '送交中')

console.log('场景 4：重新打开初次申请，按申请号取回全部处理结果')
const reopened = svc.getPhotoReceive(appNo)
check('可取回 P1 的处理结果', reopened.items.find((i) => i.照片编号 === 'PHOT-1001')['处理结果'] === '已采用')
const p2Before = reopened.items.find((i) => i.照片编号 === 'PHOT-1002')
const p3Before = reopened.items.find((i) => i.照片编号 === 'PHOT-1003')
check('P2/P3 仍为待处理，恢复送交后才能得到去向与原因', p2Before.处理结果 === '待处理' && p3Before.处理结果 === '待处理')

console.log('场景 5：恢复送交，接着把 P2/P3 处理完')
const resumed = svc.resumePhotoReceive(appNo)
check('恢复送交成功', resumed.ok, resumed.message)
check('申请进入已送复核', resumed.状态 === '已送复核', resumed.message)
detail = svc.getPhotoReceive(appNo)
const p2 = detail.items.find((i) => i.照片编号 === 'PHOT-1002')
const p3 = detail.items.find((i) => i.照片编号 === 'PHOT-1003')
check('P2 未采用', p2.处理结果 === '未采用')
check('P2 给出签入去向 REVI-1002', p2.未采用原因.includes('REVI-1002'), p2.未采用原因)
check('P2 照片行仍只归属 REVI-1002，未被北坡单签入', photoRow('PHOT-1002')['签入复核单'] === 'REVI-1002')
check('P3 未采用', p3.处理结果 === '未采用')
check('P3 给出同名南坡原因', p3.未采用原因.includes('南坡') && p3.未采用原因.includes('北坡'), p3.未采用原因)
check('P3 未产生任何签入', !photoRow('PHOT-1003')['签入复核单'])
check('仅 P1 一张被采用', detail.items.filter((i) => i.处理结果 === '已采用').map((i) => i.照片编号).join() === 'PHOT-1001')

console.log('场景 6：两窗口同时提交 P2 的归属约束')
const rival = svc.submitPhotoReceive(
  { 到访编号: 'VISI-2001', 照片编号列表: ['PHOT-1002'] },
)
const rivalAppNo = rival.申请号
const rivalDetail = svc.getPhotoReceive(rivalAppNo)
const rivalP2 = rivalDetail.items.find((i) => i.照片编号 === 'PHOT-1002')
check('北坡另起申请收 P2 仍被拒绝', rivalP2.处理结果 === '未采用' && rivalP2.未采用原因.includes('REVI-1002'))
check('P2 签入归属没有被改写', photoRow('PHOT-1002')['签入复核单'] === 'REVI-1002')
const rivalReview = reviewRowByCode('REVI-1002')
const rivalAgain = svc.completeReview(rivalReview.id)
check('原签入窗口重复办理已确认复核单幂等返回', rivalAgain.ok && rivalAgain.采用照片.join() === 'PHOT-1002')
check('别单复核单状态不被改动', reviewRowByCode('REVI-1002').status === '已确认')

console.log('场景 7：复核办理的乐观并发——版本不符则原单保留')
const conflict = svc.completeReview(northReview.id, 999)
check('版本冲突被识别', conflict.ok === false && conflict.code === 'VERSION_CONFLICT', conflict.message)
check('冲突时复核单仍保留待确认', reviewRowByCode(northReview['记录编号']).status === '待确认')

console.log('场景 8：剔除 P2/P3 后按原申请号重新提交（幂等，P1 不重复生效）')
const resubmit = svc.submitPhotoReceive(
  { 到访编号: 'VISI-2001', 照片编号列表: ['PHOT-1001'] },
  appNo,
)
check('重交走原申请号', resubmit.ok && resubmit.申请号 === appNo, resubmit.message)
detail = svc.getPhotoReceive(appNo)
check('明细仍是 3 条，没有重复 P1', detail.items.length === 3 && detail.items.filter((i) => i.照片编号 === 'PHOT-1001').length === 1)
check('P1 仍只采用一次', detail.items.filter((i) => i.处理结果 === '已采用').length === 1)
check('照片行签入章保持不变', photoRow('PHOT-1001')['签入复核单'] === northReview['记录编号'])

console.log('场景 9：办理完成复核，确认记录可追到原申请号和已生效照片')
const done = svc.completeReview(northReview.id)
check('复核完成', done.ok, done.message)
check('回执带原申请号', done.申请号 === appNo)
check('回执采用照片仅 P1', done.采用照片.join() === 'PHOT-1001')
const finishedReview = reviewRowByCode(northReview['记录编号'])
check('复核单已确认并记录关联申请号', finishedReview.status === '已确认' && finishedReview['关联申请号'] === appNo)
check('复核单采用照片字段可追溯', finishedReview['采用照片'] === 'PHOT-1001')
check('申请状态为已完成', svc.getPhotoReceive(appNo).application.状态 === '已完成')
check('版本号自增', svc.getPhotoReceive(appNo).application.version === 2)

console.log('场景 10：完成后重复办理 / 重复送交均幂等')
const again = svc.completeReview(northReview.id)
check('重复完成复核不重复生效', again.ok && again.采用照片.join() === 'PHOT-1001')
const againSubmit = svc.submitPhotoReceive(
  { 到访编号: 'VISI-2001', 照片编号列表: ['PHOT-1001', 'PHOT-1002', 'PHOT-1003'] },
  appNo,
)
check('已完成申请重复送交被直接受理且不改动结果', againSubmit.ok && againSubmit.状态 === '已完成')
check('P1 全局仍只签入一次', photoRow('PHOT-1001')['签入复核单'] === northReview['记录编号'])

console.log('场景 11：按原申请号追溯本次采用的照片')
const trace = svc.getPhotoReceive(appNo)
const adopted = trace.items.filter((i) => i.处理结果 === '已采用').map((i) => i.照片编号)
check('凭原申请号查到采用照片', adopted.join() === 'PHOT-1001')
const rejections = trace.items.filter((i) => i.处理结果 === '未采用')
check('P2 去向、P3 原因都可在原申请里取回', rejections.some((i) => i.照片编号 === 'PHOT-1002' && i.未采用原因.includes('REVI-1002')) && rejections.some((i) => i.照片编号 === 'PHOT-1003' && i.未采用原因.includes('南坡')))

console.log('场景 12：异常输入防护')
const noVisit = svc.submitPhotoReceive({ 到访编号: 'VISI-4040', 照片编号列表: ['PHOT-1001'] })
check('到访不存在被拒绝', noVisit.ok === false)
const noPhoto = svc.submitPhotoReceive({ 到访编号: 'VISI-2001', 照片编号列表: [] })
check('未选照片被拒绝', noPhoto.ok === false)

if (failures) {
  console.error(`\n${failures} 项断言失败`)
  process.exit(1)
}
console.log('\n全部断言通过')
