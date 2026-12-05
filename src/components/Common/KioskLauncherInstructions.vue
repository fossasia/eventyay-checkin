<script setup>
import { computed, nextTick, onBeforeUnmount, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { CheckIcon } from '@heroicons/vue/20/solid'
import StandardButton from '@/components/Common/StandardButton.vue'
import {
  buildChromeKioskCommand,
  buildFirefoxKioskCommand,
  getPlatformLabel,
  getShellLabel
} from '@/utils/kioskLauncher'
import { useNotificationStore } from '@/stores/notification'

const COPIED_RESET_DELAY_MS = 2000

const props = defineProps({
  targetUrl: {
    type: String,
    required: true
  },
  intro: {
    type: String,
    default: ''
  },
  showRegistrationSteps: {
    type: Boolean,
    default: false
  }
})

const { t } = useI18n()
const notificationStore = useNotificationStore()
const copiedState = reactive({
  chrome: false,
  firefox: false
})
const liveAnnouncement = ref('')
const copyTimers = {
  chrome: null,
  firefox: null
}
const latestCopyRequestIds = {
  chrome: 0,
  firefox: 0
}
let latestAnnouncementRequestId = 0
let announcementTimer = null
let isUnmounted = false

const chromeKioskCommand = computed(() => buildChromeKioskCommand(props.targetUrl))
const firefoxKioskCommand = computed(() => buildFirefoxKioskCommand(props.targetUrl))
const kioskPlatformLabel = computed(() => getPlatformLabel())
const kioskShellLabel = computed(() => getShellLabel())

const browserLaunchers = computed(() => [
  {
    id: 'chrome',
    name: 'Google Chrome',
    recommended: true,
    command: chromeKioskCommand.value,
    buttonLabel: t('kiosk.copy_chrome_command')
  },
  {
    id: 'firefox',
    name: 'Mozilla Firefox',
    recommended: false,
    command: firefoxKioskCommand.value,
    buttonLabel: t('kiosk.copy_firefox_command')
  }
])

function clearBrowserTimer(browser) {
  if (copyTimers[browser]) {
    clearTimeout(copyTimers[browser])
    copyTimers[browser] = null
  }
}

function clearAnnouncementTimer() {
  if (announcementTimer) {
    clearTimeout(announcementTimer)
    announcementTimer = null
  }
}

async function announceCopySuccess(browser, requestId) {
  const announcementId = ++latestAnnouncementRequestId
  clearAnnouncementTimer()
  liveAnnouncement.value = ''
  await nextTick()
  if (
    isUnmounted ||
    announcementId !== latestAnnouncementRequestId ||
    requestId !== latestCopyRequestIds[browser]
  ) {
    return
  }
  announcementTimer = setTimeout(() => {
    announcementTimer = null
    if (
      isUnmounted ||
      announcementId !== latestAnnouncementRequestId ||
      requestId !== latestCopyRequestIds[browser]
    ) {
      return
    }
    liveAnnouncement.value = `${browser} ${t('common.copied')}`
  }, 0)
}

async function copyKioskCommand(command, browser) {
  const requestId = ++latestCopyRequestIds[browser]
  try {
    if (!navigator?.clipboard?.writeText) {
      throw new Error('Clipboard API unavailable')
    }
    await navigator.clipboard.writeText(command)
    if (isUnmounted || requestId !== latestCopyRequestIds[browser]) {
      return
    }
    clearBrowserTimer(browser)
    copiedState[browser] = true
    copyTimers[browser] = setTimeout(() => {
      copiedState[browser] = false
      copyTimers[browser] = null
    }, COPIED_RESET_DELAY_MS)
    await announceCopySuccess(browser, requestId)
  } catch {
    if (isUnmounted || requestId !== latestCopyRequestIds[browser]) {
      return
    }
    clearBrowserTimer(browser)
    copiedState[browser] = false
    notificationStore.addNotification(
      [t('kiosk.copy_failed_title'), t('kiosk.copy_failed_desc')],
      'warning'
    )
  }
}

onBeforeUnmount(() => {
  isUnmounted = true
  clearAnnouncementTimer()
  clearBrowserTimer('chrome')
  clearBrowserTimer('firefox')
})
</script>

<template>
  <div>
    <p v-if="intro" class="text-center text-xs leading-relaxed text-body-muted">
      {{ intro }}
    </p>
    <p v-else class="text-center text-xs leading-relaxed text-body-muted">
      {{ t('kiosk.platform_commands', { platform: kioskPlatformLabel, shell: kioskShellLabel }) }}
    </p>

    <ol
      v-if="showRegistrationSteps"
      class="mt-3 list-inside list-decimal space-y-2 text-left text-xs leading-relaxed text-body-muted"
    >
      <li>{{ t('kiosk.step_copy_chrome') }}</li>
      <li>{{ t('kiosk.step_register_in_window') }}</li>
    </ol>

    <ul v-else class="mt-3 space-y-1.5 text-left text-xs leading-relaxed text-body-muted">
      <li class="flex gap-2">
        <span class="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" aria-hidden="true" />
        <span>{{ t('kiosk.feature_fullscreen') }}</span>
      </li>
      <li class="flex gap-2">
        <span class="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" aria-hidden="true" />
        <span>{{ t('kiosk.feature_silent_print') }}</span>
      </li>
      <li class="flex gap-2">
        <span class="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-primary" aria-hidden="true" />
        <span>{{ t('kiosk.feature_browser_profile') }}</span>
      </li>
    </ul>

    <div class="mt-4 space-y-3 text-left">
      <div
        v-for="browser in browserLaunchers"
        :key="browser.id"
        class="rounded-xl border border-surface-border bg-surface-muted p-3"
      >
        <div class="flex flex-wrap items-center gap-1.5">
          <p class="text-xs font-semibold text-body">{{ browser.name }}</p>
          <span
            v-if="browser.recommended"
            class="rounded-full bg-primary/10 px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide text-primary"
          >
            {{ t('common.recommended') }}
          </span>
        </div>
        <pre
          class="mt-2 overflow-x-auto rounded-lg bg-surface px-2.5 py-1.5 text-[10px] leading-snug text-body"
          >{{ browser.command }}</pre>
        <StandardButton
          type="button"
          :text="copiedState[browser.id] ? t('common.copied') : browser.buttonLabel"
          :icon="copiedState[browser.id] ? CheckIcon : null"
          :variant="copiedState[browser.id] ? 'success' : 'primary'"
          size="sm"
          block
          class="mt-2 motion-reduce:transition-none"
          :data-testid="`copy-${browser.id}-command`"
          @click="copyKioskCommand(browser.command, browser.id)"
        />
      </div>
    </div>

    <p role="status" aria-live="polite" class="sr-only">
      {{ liveAnnouncement }}
    </p>
  </div>
</template>
