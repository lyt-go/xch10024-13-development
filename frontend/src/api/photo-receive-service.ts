import {
  PHOTO_RECEIVE_ITEM_STORAGE_KEY,
  PHOTO_RECEIVE_STORAGE_KEY,
  listCollection,
  listRows,
  saveCollection,
  saveRows,
} from '@/data/local-store'
import type { ActionResult, EntryRow } from '@/data/types'
import {
  APP_STATUS_ORDER,
  ITEM_STATUS_ORDER,
  evaluatePhoto,
  isSettled,
  nextCode,
} from '@/domain/photoReceive'
import type {
  ApplicationStatus,
  ItemResult,
  PhotoReceiveApplication,
  PhotoReceiveItem,
} from '@/domain/photoReceive'

// 批量接收照片索引的业务服务：
// - 一份送交申请带一个申请号，逐张照片独立落盘（发送页中途关闭也能取回）；
// - 照片凭据和实际到访绑定：拍摄地点不符、已被别单签入的照片一律不采用；
// - 同一申请号重交幂等，已采用照片只生效一次；
// - 复核完成走乐观并发，申请仍在送交中或版本不符时原单保留、可恢复续办。

const APP_PREFIX = 'PRCV'
const REVIEW_PREFIX = 'REVI'
const CODE_WIDTH = 4

export type PhotoReceiveDetail = {
  application: PhotoReceiveApplication
  items: PhotoReceiveItem[]
}

export type SubmitPhotoInput = {
  到访编号: string
  照片编号列表: string[]
  观察人员?: string
  备注?: string
  // 模拟发送页在收到回执前关闭：本次最多处理多少张待处理照片，其余留在「送交中」。
  中断处理数?: number
}

export type SubmitPhotoResult = ActionResult & {
  申请号?: string
  状态?: ApplicationStatus
  明细?: PhotoReceiveItem[]
  已中断?: boolean
}

function readApplications(): PhotoReceiveApplication[] {
  return listCollection<PhotoReceiveApplication>(PHOTO_RECEIVE_STORAGE_KEY)
}

function readItems(): PhotoReceiveItem[] {
  return listCollection<PhotoReceiveItem>(PHOTO_RECEIVE_ITEM_STORAGE_KEY)
}

function writeApplications(rows: PhotoReceiveApplication[]): void {
  saveCollection(PHOTO_RECEIVE_STORAGE_KEY, rows)
}

function writeItems(rows: PhotoReceiveItem[]): void {
  saveCollection(PHOTO_RECEIVE_ITEM_STORAGE_KEY, rows)
}

function findRow(key: string, field: string, value: string): EntryRow | undefined {
  return listRows(key).find((row) => String(row[field] ?? '') === value)
}

function nowText(): string {
  return new Date().toISOString()
}

export function listPhotoReceives(): PhotoReceiveApplication[] {
  return readApplications().slice().sort((a, b) => b.id - a.id)
}

export function getPhotoReceive(applicationNo: string): PhotoReceiveDetail | undefined {
  const application = readApplications().find((row) => row.申请号 === applicationNo)
  if (!application) return undefined
  const items = readItems()
    .filter((row) => row.申请号 === applicationNo)
    .sort((a, b) => a.处理顺序 - b.处理顺序)
  return { application, items }
}

function nextApplicationId(): number {
  return readApplications().reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1
}

function nextReviewIdentity(): { id: number; code: string } {
  const rows = listRows('review')
  const id = rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1
  const sequence = rows.reduce((max, row) => {
    const code = String(row['记录编号'] ?? '')
    const matched = code.match(/(\d+)$/)
    return matched ? Math.max(max, Number(matched[1])) : max
  }, 0) + 1
  return { id, code: nextCode(REVIEW_PREFIX, CODE_WIDTH, sequence) }
}

// 送交时同步开出一张待确认复核单，采用照片逐张回填，复核页可直接办理。
function createReviewRow(applicationNo: string, reviewer: string): { id: number; code: string } {
  const identity = nextReviewIdentity()
  const rows = listRows('review')
  const row: EntryRow = {
    id: identity.id,
    status: '待确认',
    pending: true,
    abnormal: false,
    记录编号: identity.code,
    复核人员: reviewer,
    修订说明: `批量接收照片送交，申请号 ${applicationNo}`,
    关联申请号: applicationNo,
    采用照片: '',
    登记编号: identity.code,
    负责人: reviewer,
    生效版本: 'v1',
    附注: '',
  }
  saveRows('review', [...rows, row])
  return identity
}

function syncAdoptedPhotos(applicationNo: string, reviewCode: string): void {
  const adopted = readItems()
    .filter((row) => row.申请号 === applicationNo && row.处理结果 === '已采用')
    .map((row) => row.照片编号)
  const rows = listRows('review')
  const index = rows.findIndex((row) => String(row['记录编号'] ?? '') === reviewCode)
  if (index < 0) return
  rows[index] = { ...rows[index], 采用照片: adopted.join('、') }
  saveRows('review', rows)
}

// 处理一张待处理照片：核对签入归属与拍摄地点，采用的照片当场盖签入章。
// 每一步都立即落盘，保证中途关闭后已写入的采用结果不丢、不重。
function processItem(
  item: PhotoReceiveItem,
  visitSite: string,
  reviewCode: string,
): PhotoReceiveItem {
  const photo = findRow('photo', '登记编号', item.照片编号)
  const verdict = evaluatePhoto({
    photo,
    photoNo: item.照片编号,
    visitSite,
    applicationNo: item.申请号,
    reviewNo: reviewCode,
  })
  const next: PhotoReceiveItem = {
    ...item,
    处理结果: verdict.result,
    未采用原因: verdict.reason,
    签入复核单: verdict.result === '已采用' ? verdict.stampReviewNo : item.签入复核单,
  }
  if (verdict.result === '已采用' && photo) {
    const photos = listRows('photo')
    const index = photos.findIndex((row) => Number(row.id) === Number(photo.id))
    if (index >= 0) {
      photos[index] = { ...photos[index], 签入复核单: verdict.stampReviewNo }
      saveRows('photo', photos)
    }
  }
  return next
}

function saveItem(updated: PhotoReceiveItem): void {
  const rows = readItems()
  const index = rows.findIndex((row) => Number(row.id) === Number(updated.id))
  if (index >= 0) {
    rows[index] = updated
  } else {
    rows.push(updated)
  }
  writeItems(rows)
}

function settleApplication(application: PhotoReceiveApplication): PhotoReceiveApplication {
  const pending = readItems().some(
    (row) => row.申请号 === application.申请号 && row.处理结果 === '待处理',
  )
  const rows = readApplications()
  const index = rows.findIndex((row) => row.申请号 === application.申请号)
  if (index < 0) return application
  const next: PhotoReceiveApplication = {
    ...application,
    状态: pending ? '送交中' : '已送复核',
  }
  rows[index] = next
  writeApplications(rows)
  return next
}

export function submitPhotoReceive(
  input: SubmitPhotoInput,
  applicationNo?: string,
): SubmitPhotoResult {
  const visit = findRow('visit', '登记编号', input.到访编号.trim())
  if (!visit) {
    return { ok: false, message: `没有找到登记编号为 ${input.到访编号} 的到访记录` }
  }
  const visitSite = String(visit['点位名称'] ?? '').trim()
  const photoNos = Array.from(new Set(input.照片编号列表.map((value) => value.trim()).filter(Boolean)))
  if (!photoNos.length) {
    return { ok: false, message: '请至少选择一张照片索引后再送交' }
  }

  let application: PhotoReceiveApplication
  let reviewCode: string
  const applications = readApplications()

  if (applicationNo) {
    const existing = applications.find((row) => row.申请号 === applicationNo)
    if (!existing) {
      return { ok: false, message: `没有找到申请号为 ${applicationNo} 的送交申请` }
    }
    if (existing.状态 === '已完成') {
      const detail = getPhotoReceive(applicationNo)
      return {
        ok: true,
        message: `申请 ${applicationNo} 已完成复核，无需重复送交`,
        申请号: applicationNo,
        状态: existing.状态,
        明细: detail?.items ?? [],
      }
    }
    application = existing
    reviewCode = existing.复核单编号
    // 重交时新补进来的照片追加为待处理明细；已有明细（含未采用）原样保留，保证幂等。
    const known = new Set(readItems().filter((row) => row.申请号 === applicationNo).map((row) => row.照片编号))
    const appended = photoNos.filter((no) => !known.has(no))
    if (appended.length) {
      const items = readItems()
      let itemId = items.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0)
      let order = items
        .filter((row) => row.申请号 === applicationNo)
        .reduce((max, row) => Math.max(max, Number(row.处理顺序) || 0), 0)
      for (const no of appended) {
        itemId += 1
        order += 1
        const photo = findRow('photo', '登记编号', no)
        items.push({
          id: itemId,
          申请号: applicationNo,
          照片编号: no,
          照片标识: String(photo?.['拍摄对象'] ?? no),
          拍摄地点: String(photo?.['拍摄地点'] ?? ''),
          处理结果: '待处理',
          未采用原因: '',
          签入复核单: String(photo?.['签入复核单'] ?? ''),
          处理顺序: order,
        })
      }
      writeItems(items)
    }
  } else {
    const id = nextApplicationId()
    const code = nextCode(APP_PREFIX, CODE_WIDTH, id)
    const reviewer = input.观察人员?.trim() || String(visit['观察人员'] ?? '现场人员')
    const review = createReviewRow(code, reviewer)
    reviewCode = review.code
    application = {
      id,
      申请号: code,
      到访编号: input.到访编号.trim(),
      到访点位: visitSite,
      观察人员: reviewer,
      状态: '送交中',
      version: 1,
      复核单编号: reviewCode,
      创建时刻: nowText(),
      完成时刻: '',
      备注: input.备注?.trim() ?? '',
    }
    writeApplications([...readApplications(), application])

    const items = readItems()
    let itemId = items.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0)
    let order = 0
    for (const no of photoNos) {
      itemId += 1
      order += 1
      const photo = findRow('photo', '登记编号', no)
      items.push({
        id: itemId,
        申请号: code,
        照片编号: no,
        照片标识: String(photo?.['拍摄对象'] ?? no),
        拍摄地点: String(photo?.['拍摄地点'] ?? ''),
        处理结果: '待处理',
        未采用原因: '',
        签入复核单: String(photo?.['签入复核单'] ?? ''),
        处理顺序: order,
      })
    }
    writeItems(items)
  }

  // 逐张处理、逐张落盘；中断配额用完就停，申请保留在「送交中」等待恢复送交。
  let budget = Number.isFinite(input.中断处理数) ? Number(input.中断处理数) : Number.POSITIVE_INFINITY
  let interrupted = false
  for (const item of readItems()
    .filter((row) => row.申请号 === application.申请号 && row.处理结果 === '待处理')
    .sort((a, b) => a.处理顺序 - b.处理顺序)) {
    if (budget <= 0) {
      interrupted = true
      break
    }
    const updated = processItem(item, visitSite, reviewCode)
    saveItem(updated)
    syncAdoptedPhotos(application.申请号, reviewCode)
    budget -= 1
  }

  const settled = settleApplication(application)
  const detail = getPhotoReceive(settled.申请号)
  const adopted = detail?.items.filter((row) => row.处理结果 === '已采用').length ?? 0
  const rejected = detail?.items.filter((row) => row.处理结果 === '未采用').length ?? 0
  const pending = detail?.items.filter((row) => row.处理结果 === '待处理').length ?? 0
  const head = interrupted
    ? `送交在写入 ${adopted + rejected} 张后中断，申请 ${settled.申请号} 保留在「送交中」，可恢复送交续办`
    : `申请 ${settled.申请号} 已送交：采用 ${adopted} 张、未采用 ${rejected} 张`
  return {
    ok: true,
    message: pending ? `${head}，仍有 ${pending} 张待处理` : head,
    申请号: settled.申请号,
    状态: settled.状态,
    明细: detail?.items ?? [],
    已中断: interrupted || pending > 0,
  }
}

// 恢复送交：接着处理原申请里还没记全的逐张结果，申请号与已生效照片都不变。
export function resumePhotoReceive(applicationNo: string, 中断处理数?: number): SubmitPhotoResult {
  const detail = getPhotoReceive(applicationNo)
  if (!detail) {
    return { ok: false, message: `没有找到申请号为 ${applicationNo} 的送交申请` }
  }
  return submitPhotoReceive(
    {
      到访编号: detail.application.到访编号,
      照片编号列表: detail.items.map((row) => row.照片编号),
      观察人员: detail.application.观察人员,
      备注: detail.application.备注,
      中断处理数,
    },
    applicationNo,
  )
}

export type CompleteReviewResult = ActionResult & {
  code?: 'NOT_LINKED' | 'STILL_SENDING' | 'VERSION_CONFLICT'
  申请号?: string
  采用照片?: string[]
  version?: number
}

// 完成复核：只有申请已全部送交（没有待处理照片）才能办成；
// 冲突时不动任何数据，原复核单保留，现场恢复送交后再办。
export function completeReview(reviewId: number, expectedVersion?: number): CompleteReviewResult {
  const reviews = listRows('review')
  const index = reviews.findIndex((row) => Number(row.id) === Number(reviewId))
  if (index < 0) {
    return { ok: false, message: `没有找到编号为 ${reviewId} 的日志复核单` }
  }
  const review = reviews[index]
  const applicationNo = String(review['关联申请号'] ?? '').trim()
  if (!applicationNo) {
    return { ok: false, code: 'NOT_LINKED', message: '该复核单未关联批量送交申请' }
  }
  // 已确认复核单重复办理：幂等返回，不依赖申请是否仍在本机，保证别单窗口的操作不被打扰。
  if (String(review.status) === '已确认') {
    const adopted = String(review['采用照片'] ?? '')
      .split('、')
      .map((value) => value.trim())
      .filter(Boolean)
    return {
      ok: true,
      message: `复核单此前已完成，采用照片：${adopted.length ? adopted.join('、') : '无'}`,
      申请号: applicationNo,
      采用照片: adopted,
    }
  }
  const application = readApplications().find((row) => row.申请号 === applicationNo)
  if (!application) {
    return { ok: false, message: `复核单关联的申请 ${applicationNo} 不存在，不能完成复核` }
  }
  if (expectedVersion !== undefined && expectedVersion !== application.version) {
    return {
      ok: false,
      code: 'VERSION_CONFLICT',
      message: `申请 ${applicationNo} 已被另一处页面更新（版本 ${application.version}），本次复核未写入，原单保留`,
      申请号: applicationNo,
      version: application.version,
    }
  }
  if (application.状态 === '已完成') {
    const adopted = readItems()
      .filter((row) => row.申请号 === applicationNo && row.处理结果 === '已采用')
      .map((row) => row.照片编号)
    return {
      ok: true,
      message: `申请 ${applicationNo} 的复核此前已完成，采用照片可凭原申请号追溯`,
      申请号: applicationNo,
      采用照片: adopted,
      version: application.version,
    }
  }
  const pending = readItems().some(
    (row) => row.申请号 === applicationNo && row.处理结果 === '待处理',
  )
  if (application.状态 === '送交中' || pending) {
    return {
      ok: false,
      code: 'STILL_SENDING',
      message: `申请 ${applicationNo} 仍在送交中，逐张照片尚未记全，原复核单保留，请先恢复送交再办理复核`,
      申请号: applicationNo,
      version: application.version,
    }
  }

  const adopted = readItems()
    .filter((row) => row.申请号 === applicationNo && row.处理结果 === '已采用')
    .map((row) => row.照片编号)
  const nextReviews = listRows('review')
  const reviewIndex = nextReviews.findIndex((row) => Number(row.id) === Number(reviewId))
  nextReviews[reviewIndex] = {
    ...nextReviews[reviewIndex],
    status: '已确认',
    pending: false,
    采用照片: adopted.join('、'),
    生效版本: `v${application.version + 1}`,
  }
  saveRows('review', nextReviews)

  const applications = readApplications()
  const appIndex = applications.findIndex((row) => row.申请号 === applicationNo)
  const nextApplication: PhotoReceiveApplication = {
    ...applications[appIndex],
    状态: '已完成' as ApplicationStatus,
    version: applications[appIndex].version + 1,
    完成时刻: nowText(),
  }
  applications[appIndex] = nextApplication
  writeApplications(applications)

  return {
    ok: true,
    message: `复核完成：申请 ${applicationNo} 已确认，生效照片 ${adopted.length} 张，可凭原申请号追溯`,
    申请号: applicationNo,
    采用照片: adopted,
    version: nextApplication.version,
  }
}

export function itemResultLabel(result: ItemResult): string {
  return ITEM_STATUS_ORDER.includes(result) ? result : '待处理'
}

export function applicationStatusLabel(status: string): string {
  return (APP_STATUS_ORDER as readonly string[]).includes(status) ? status : '送交中'
}
