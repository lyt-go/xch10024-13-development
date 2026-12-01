import type { EntryRow } from '@/data/types'

// 批量接收照片索引：现场人员把同一趟到访的整组照片一次性送交日志复核。
// 一份送交申请（photoReceive）挂多条逐张处理明细（photoReceiveItem），
// 每条明细独立落盘，发送页中途关闭也能按申请号取回继续办。

export const MODULE = 'photoReceive'
export const ITEM_MODULE = 'photoReceiveItem'
export const ENTITY = '照片送交申请'
export const NAME = '批量接收照片'

export const APP_STATUS_ORDER = ['送交中', '已送复核', '已完成'] as const
export type ApplicationStatus = (typeof APP_STATUS_ORDER)[number]

export const ITEM_STATUS_ORDER = ['待处理', '已采用', '未采用'] as const
export type ItemResult = (typeof ITEM_STATUS_ORDER)[number]

// 未采用原因：照片凭据必须和实际到访绑定，或已被别的复核单签入。
export const REJECT_REASON = {
  siteMismatch: (photoSite: string, visitSite: string) =>
    `照片拍摄地点「${photoSite}」与到访点位「${visitSite}」不一致，同名异地不得作为本趟到访凭据`,
  checkedElsewhere: (reviewNo: string) => `照片已由另一窗口签入复核单「${reviewNo}」，本单不得重复签入`,
  photoMissing: (photoNo: string) => `照片索引「${photoNo}」不存在，无法核对`,
} as const

export type PhotoReceiveApplication = {
  id: number
  申请号: string
  到访编号: string
  到访点位: string
  观察人员: string
  状态: ApplicationStatus
  version: number
  复核单编号: string
  创建时刻: string
  完成时刻: string
  备注: string
}

export type PhotoReceiveItem = {
  id: number
  申请号: string
  照片编号: string
  照片标识: string
  拍摄地点: string
  处理结果: ItemResult
  未采用原因: string
  签入复核单: string
  处理顺序: number
}

export function nextCode(prefix: string, width: number, sequence: number): string {
  return `${prefix}-${String(sequence).padStart(width, '0')}`
}

// 单张照片的核对规则：先看照片是否存在，再看签入归属，最后看出访地点是否一致。
// 返回「采用 / 未采用 + 原因」，并给出照片行需要补盖的签入字段。
export function evaluatePhoto(input: {
  photo: EntryRow | undefined
  photoNo: string
  visitSite: string
  applicationNo: string
  reviewNo: string
}): { result: ItemResult; reason: string; stampReviewNo: string } {
  const { photo, photoNo, visitSite, applicationNo, reviewNo } = input
  if (!photo) {
    return { result: '未采用', reason: REJECT_REASON.photoMissing(photoNo), stampReviewNo: '' }
  }
  const photoSite = String(photo['拍摄地点'] ?? '').trim()
  const ownerReview = String(photo['签入复核单'] ?? '').trim()
  if (ownerReview && ownerReview !== reviewNo) {
    return { result: '未采用', reason: REJECT_REASON.checkedElsewhere(ownerReview), stampReviewNo: '' }
  }
  if (photoSite !== visitSite) {
    return { result: '未采用', reason: REJECT_REASON.siteMismatch(photoSite, visitSite), stampReviewNo: '' }
  }
  return { result: '已采用', reason: '', stampReviewNo: reviewNo || applicationNo }
}

// 一张照片在同一申请里只生效一次：重交时跳过已经采用的明细。
export function isSettled(item: Pick<PhotoReceiveItem, '处理结果'>): boolean {
  return item.处理结果 === '已采用' || item.处理结果 === '未采用'
}
