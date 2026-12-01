// 端到端验证用入口：把批量接收照片相关能力集中导出，供 Node 脚本打包后驱动。
export {
  completeReview,
  getPhotoReceive,
  listPhotoReceives,
  resumePhotoReceive,
  submitPhotoReceive,
} from '@/api/photo-receive-service'
export { listRows, saveRows, PHOTO_RECEIVE_STORAGE_KEY, PHOTO_RECEIVE_ITEM_STORAGE_KEY } from '@/data/local-store'
export { SEED_ROWS } from '@/data/seed'
