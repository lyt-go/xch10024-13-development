<template>
  <div v-if="open" class="modal-backdrop" data-testid="photo-receive-modal" @click.self="emit('close')">
    <section class="modal photo-receive-modal">
      <header class="pr-head">
        <h3>批量接收照片索引</h3>
        <button class="link" type="button" data-testid="pr-close" @click="emit('close')">关闭</button>
      </header>

      <div class="pr-tabs">
        <button
          class="btn"
          :class="{ primary: tab === 'submit' }"
          type="button"
          data-testid="pr-tab-submit"
          @click="tab = 'submit'"
        >
          整组送交
        </button>
        <button
          class="btn"
          :class="{ primary: tab === 'lookup' }"
          type="button"
          data-testid="pr-tab-lookup"
          @click="switchLookup"
        >
          取回申请结果
        </button>
      </div>

      <div v-if="tab === 'submit'" class="pr-pane">
        <label class="create-field">
          <span>到访登记编号（同一趟到访）</span>
          <input v-model="visitNo" list="visit-options" data-testid="pr-visit-no" placeholder="如 VISI-2001" />
          <datalist id="visit-options">
            <option v-for="row in visitRows" :key="String(row.id)" :value="String(row['登记编号'])">
              {{ row['点位名称'] }} · {{ row['观察人员'] }}
            </option>
          </datalist>
        </label>

        <fieldset class="pr-photo-pick" data-testid="pr-photo-pick">
          <legend>勾选本次送交的照片索引（可整组一次选中）</legend>
          <label v-for="row in photoRows" :key="String(row.id)" class="pr-photo-option">
            <input
              type="checkbox"
              :value="String(row['登记编号'])"
              v-model="selectedPhotos"
              :data-testid="`pr-photo-${row['登记编号']}`"
            />
            <span>
              <strong>{{ row['登记编号'] }} · {{ row['拍摄对象'] }}</strong>
              <small>
                拍摄地点：{{ row['拍摄地点'] || '—' }}
                <em v-if="row['签入复核单']">｜已签入复核单：{{ row['签入复核单'] }}</em>
              </small>
            </span>
          </label>
        </fieldset>

        <label class="create-field">
          <span>观察人员</span>
          <input v-model="observer" data-testid="pr-observer" placeholder="默认带到访记录的观察人员" />
        </label>
        <label class="create-field">
          <span>备注</span>
          <input v-model="remark" data-testid="pr-remark" />
        </label>
        <label class="create-field pr-crash">
          <span>模拟发送页在收到回执前关闭（本次最多写入张数，留空表示全部处理）</span>
          <input v-model="crashAfter" data-testid="pr-crash-after" type="number" min="0" placeholder="例如 1：只写完 P1 就中断" />
        </label>

        <p v-if="message" class="pr-message" :class="ok ? 'ok' : 'error-text'" data-testid="pr-message">
          {{ message }}
        </p>

        <div class="page-actions">
          <button class="btn" type="button" @click="emit('close')">取消</button>
          <button class="btn primary" type="button" data-testid="pr-submit" @click="onSubmit">
            送交日志复核
          </button>
        </div>
      </div>

      <div v-else class="pr-pane">
        <form class="pr-lookup" @submit.prevent="onLookup">
          <input v-model="lookupNo" data-testid="pr-lookup-no" placeholder="输入原申请号，如 PRCV-0001" />
          <button class="btn primary" type="submit" data-testid="pr-lookup-btn">取回</button>
        </form>

        <div v-if="applications.length" class="pr-app-list" data-testid="pr-app-list">
          <button
            v-for="app in applications"
            :key="app.申请号"
            type="button"
            class="pr-app-row"
            :data-testid="`pr-app-${app.申请号}`"
            @click="openApplication(app.申请号)"
          >
            <span>{{ app.申请号 }}</span>
            <span>{{ app.到访点位 }} · {{ app.到访编号 }}</span>
            <span>状态：{{ app.状态 }}</span>
            <span>复核单：{{ app.复核单编号 }}</span>
          </button>
        </div>
        <p v-else class="page-foot">暂无送交申请</p>

        <div v-if="detail" class="pr-detail" data-testid="pr-detail">
          <h4>申请 {{ detail.application.申请号 }}（版本 {{ detail.application.version }}）</h4>
          <p class="page-foot">
            到访点位：{{ detail.application.到访点位 }} ｜ 状态：{{ detail.application.状态 }}
            ｜ 复核单：{{ detail.application.复核单编号 }}
          </p>
          <table class="data-table pr-item-table">
            <thead>
              <tr>
                <th>处理顺序</th>
                <th>照片编号</th>
                <th>拍摄地点</th>
                <th>处理结果</th>
                <th>未采用原因 / 签入去向</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="item in detail.items" :key="String(item.id)" :data-testid="`pr-item-${item.照片编号}`">
                <td>{{ item.处理顺序 }}</td>
                <td>{{ item.照片编号 }}</td>
                <td>{{ item.拍摄地点 || '—' }}</td>
                <td :data-testid="`pr-result-${item.照片编号}`">{{ item.处理结果 }}</td>
                <td>{{ item.未采用原因 || (item.签入复核单 ? `已签入 ${item.签入复核单}` : '—') }}</td>
              </tr>
            </tbody>
          </table>
          <div class="page-actions">
            <button
              v-if="detail.application.状态 !== '已完成'"
              class="btn primary"
              type="button"
              data-testid="pr-resume"
              @click="onResume"
            >
              恢复送交（按原申请号续办）
            </button>
            <button class="btn" type="button" data-testid="pr-resubmit" @click="loadIntoSubmit">
              剔除未采用照片后重新提交
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'

import {
  getPhotoReceive,
  listPhotoReceives,
  resumePhotoReceive,
  submitPhotoReceive,
} from '@/api/photo-receive-service'
import { listEntries } from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import type { PhotoReceiveDetail } from '@/api/photo-receive-service'

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{
  (event: 'close'): void
  (event: 'changed'): void
}>()

const tab = ref<'submit' | 'lookup'>('submit')
const visitRows = ref<EntryRow[]>([])
const photoRows = ref<EntryRow[]>([])
const selectedPhotos = ref<string[]>([])
const visitNo = ref('')
const observer = ref('')
const remark = ref('')
const crashAfter = ref('')
const message = ref('')
const ok = ref(false)
const lookupNo = ref('')
const applications = ref(listPhotoReceives())
const detail = ref<PhotoReceiveDetail | undefined>(undefined)
const currentApplicationNo = ref('')

function refreshBaseRows() {
  visitRows.value = listEntries('visit').items
  photoRows.value = listEntries('photo').items
}

watch(
  () => props.open,
  (open) => {
    if (open) {
      refreshBaseRows()
      applications.value = listPhotoReceives()
      message.value = ''
    }
  },
  { immediate: true },
)

function crashBudget(): number | undefined {
  const value = Number(crashAfter.value)
  return crashAfter.value.trim() !== '' && Number.isFinite(value) ? value : undefined
}

async function onSubmit() {
  message.value = ''
  const result = submitPhotoReceive(
    {
      到访编号: visitNo.value,
      照片编号列表: selectedPhotos.value,
      观察人员: observer.value,
      备注: remark.value,
      中断处理数: crashBudget(),
    },
    currentApplicationNo.value || undefined,
  )
  ok.value = result.ok
  message.value = result.message
  if (result.ok && result.申请号) {
    currentApplicationNo.value = result.申请号
    refreshBaseRows()
    applications.value = listPhotoReceives()
    detail.value = getPhotoReceive(result.申请号)
    emit('changed')
  }
}

function switchLookup() {
  tab.value = 'lookup'
  applications.value = listPhotoReceives()
  detail.value = undefined
  message.value = ''
}

function onLookup() {
  const no = lookupNo.value.trim()
  if (!no) {
    message.value = '请输入申请号'
    ok.value = false
    return
  }
  openApplication(no)
}

function openApplication(no: string) {
  const found = getPhotoReceive(no)
  detail.value = found
  lookupNo.value = no
  if (!found) {
    message.value = `没有找到申请号为 ${no} 的送交申请`
    ok.value = false
  } else {
    message.value = ''
  }
}

function onResume() {
  if (!detail.value) return
  const result = resumePhotoReceive(detail.value.application.申请号, crashBudget())
  ok.value = result.ok
  message.value = result.message
  applications.value = listPhotoReceives()
  detail.value = getPhotoReceive(detail.value.application.申请号)
  refreshBaseRows()
  emit('changed')
}

// 把原申请里已采用的照片带回送交页，自动剔除未采用项，重交仍使用原申请号（幂等）。
function loadIntoSubmit() {
  if (!detail.value) return
  tab.value = 'submit'
  const app = detail.value.application
  visitNo.value = app.到访编号
  observer.value = app.观察人员
  remark.value = app.备注
  selectedPhotos.value = detail.value.items
    .filter((item) => item.处理结果 === '已采用')
    .map((item) => item.照片编号)
  currentApplicationNo.value = app.申请号
  message.value = `已载入申请 ${app.申请号} 的已采用照片，未采用项已剔除；提交仍走原申请号`
  ok.value = true
}
</script>

<style scoped>
.photo-receive-modal { width: min(760px, 100%); }
.pr-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
.pr-head h3 { margin: 0; }
.pr-tabs { display: flex; gap: 8px; margin-bottom: 12px; }
.pr-photo-pick { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; margin: 0 0 12px; }
.pr-photo-pick legend { font-size: 12px; color: var(--muted); padding: 0 4px; }
.pr-photo-option { display: flex; gap: 8px; align-items: flex-start; padding: 6px 0; border-bottom: 1px solid #f0f2f5; cursor: pointer; }
.pr-photo-option small { display: block; color: var(--muted); margin-top: 2px; }
.pr-photo-option em { font-style: normal; color: #b42318; }
.pr-crash input { max-width: 240px; }
.pr-message { font-size: 13px; margin: 6px 0; }
.pr-message.ok { color: #175849; }
.pr-lookup { display: flex; gap: 8px; margin-bottom: 12px; }
.pr-lookup input { flex: 1; border: 1px solid var(--border); border-radius: 6px; padding: 8px; }
.pr-app-list { display: flex; flex-direction: column; gap: 6px; margin-bottom: 12px; max-height: 180px; overflow: auto; }
.pr-app-row { display: grid; grid-template-columns: 1fr 1.4fr 0.8fr 1fr; gap: 8px; text-align: left; border: 1px solid var(--border); border-radius: 6px; background: #fafbfc; padding: 8px 10px; cursor: pointer; font-size: 12px; }
.pr-detail h4 { margin: 8px 0; }
.pr-item-table { font-size: 12px; }
.pr-item-table td, .pr-item-table th { padding: 6px 8px; }
</style>
