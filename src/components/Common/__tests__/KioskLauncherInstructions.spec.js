import KioskLauncherInstructions from '@/components/Common/KioskLauncherInstructions.vue'
import i18n, { setLocale } from '@/i18n'
import { useNotificationStore } from '@/stores/notification'
import { buildChromeKioskCommand, buildFirefoxKioskCommand } from '@/utils/kioskLauncher'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flushMicrotasks() {
  await Promise.resolve()
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

async function flushAnnouncement() {
  await flushMicrotasks()
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
}

describe('KioskLauncherInstructions.vue', () => {
  const targetUrl = 'https://access.eventyay.com/?kiosk=true'
  let pinia
  let writeTextMock

  beforeEach(() => {
    vi.useFakeTimers()
    pinia = createPinia()
    setActivePinia(pinia)
    setLocale('en')
    writeTextMock = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: writeTextMock },
      configurable: true
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function mountComponent() {
    return mount(KioskLauncherInstructions, {
      props: {
        targetUrl,
        showRegistrationSteps: true
      },
      global: {
        plugins: [pinia, i18n]
      }
    })
  }

  it('renders Chrome and Firefox copy buttons with matching primary blue styling and keeps Recommended label on Chrome', () => {
    const wrapper = mountComponent()
    const chromeBtn = wrapper.find('[data-testid="copy-chrome-command"]')
    const firefoxBtn = wrapper.find('[data-testid="copy-firefox-command"]')

    expect(chromeBtn.exists()).toBe(true)
    expect(firefoxBtn.exists()).toBe(true)
    expect(chromeBtn.classes()).toContain('btn-primary')
    expect(firefoxBtn.classes()).toContain('btn-primary')
    expect(chromeBtn.classes()).toContain('motion-reduce:transition-none')
    expect(firefoxBtn.classes()).toContain('motion-reduce:transition-none')
    expect(chromeBtn.text()).toBe('Copy Chrome command')
    expect(firefoxBtn.text()).toBe('Copy Firefox command')
    expect(wrapper.text()).toContain('Recommended')
  })

  it('copies Chrome command, shows green Copied! feedback with checkmark, announces status, and resets after 2 seconds', async () => {
    const wrapper = mountComponent()
    const chromeBtn = wrapper.find('[data-testid="copy-chrome-command"]')
    const firefoxBtn = wrapper.find('[data-testid="copy-firefox-command"]')

    await chromeBtn.trigger('click')
    await flushAnnouncement()

    expect(writeTextMock).toHaveBeenCalledWith(buildChromeKioskCommand(targetUrl))
    expect(chromeBtn.classes()).toContain('btn-success')
    expect(chromeBtn.classes()).not.toContain('btn-primary')
    expect(chromeBtn.text()).toBe('Copied!')
    expect(chromeBtn.find('svg').exists()).toBe(true)

    expect(firefoxBtn.classes()).toContain('btn-primary')
    expect(firefoxBtn.text()).toBe('Copy Firefox command')
    expect(wrapper.find('[role="status"]').text()).toBe('chrome Copied!')

    await vi.advanceTimersByTimeAsync(2000)
    await nextTick()

    expect(chromeBtn.classes()).toContain('btn-primary')
    expect(chromeBtn.text()).toBe('Copy Chrome command')
    expect(chromeBtn.find('svg').exists()).toBe(false)
  })

  it('copies Firefox command and keeps Chrome and Firefox copied states independent', async () => {
    const wrapper = mountComponent()
    const chromeBtn = wrapper.find('[data-testid="copy-chrome-command"]')
    const firefoxBtn = wrapper.find('[data-testid="copy-firefox-command"]')

    await chromeBtn.trigger('click')
    await flushMicrotasks()

    await vi.advanceTimersByTimeAsync(1000)
    await firefoxBtn.trigger('click')
    await flushMicrotasks()

    expect(writeTextMock).toHaveBeenNthCalledWith(1, buildChromeKioskCommand(targetUrl))
    expect(writeTextMock).toHaveBeenNthCalledWith(2, buildFirefoxKioskCommand(targetUrl))
    expect(chromeBtn.classes()).toContain('btn-success')
    expect(firefoxBtn.classes()).toContain('btn-success')

    // At 2000ms total, Chrome resets while Firefox still has 1000ms remaining
    await vi.advanceTimersByTimeAsync(1000)
    await nextTick()

    expect(chromeBtn.classes()).toContain('btn-primary')
    expect(chromeBtn.text()).toBe('Copy Chrome command')
    expect(firefoxBtn.classes()).toContain('btn-success')
    expect(firefoxBtn.text()).toBe('Copied!')

    // At 3000ms total, Firefox resets too
    await vi.advanceTimersByTimeAsync(1000)
    await nextTick()

    expect(firefoxBtn.classes()).toContain('btn-primary')
    expect(firefoxBtn.text()).toBe('Copy Firefox command')
  })

  it('ignores stale older request failures when a newer request for the same browser succeeds', async () => {
    const firstCopy = createDeferred()
    const secondCopy = createDeferred()
    writeTextMock.mockReturnValueOnce(firstCopy.promise).mockReturnValueOnce(secondCopy.promise)

    const wrapper = mountComponent()
    const notificationStore = useNotificationStore()
    const addNotificationSpy = vi.spyOn(notificationStore, 'addNotification')
    const chromeBtn = wrapper.find('[data-testid="copy-chrome-command"]')

    await chromeBtn.trigger('click')
    await chromeBtn.trigger('click')

    secondCopy.resolve()
    await flushAnnouncement()

    expect(chromeBtn.classes()).toContain('btn-success')
    expect(chromeBtn.text()).toBe('Copied!')
    expect(wrapper.find('[role="status"]').text()).toBe('chrome Copied!')

    firstCopy.reject(new Error('Stale failure'))
    await flushMicrotasks()

    expect(chromeBtn.classes()).toContain('btn-success')
    expect(chromeBtn.text()).toBe('Copied!')
    expect(addNotificationSpy).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(2000)
    await nextTick()

    expect(chromeBtn.classes()).toContain('btn-primary')
    expect(chromeBtn.text()).toBe('Copy Chrome command')
  })

  it('ignores stale older request successes when a newer request for the same browser fails', async () => {
    const firstCopy = createDeferred()
    const secondCopy = createDeferred()
    writeTextMock.mockReturnValueOnce(firstCopy.promise).mockReturnValueOnce(secondCopy.promise)

    const wrapper = mountComponent()
    const notificationStore = useNotificationStore()
    const addNotificationSpy = vi.spyOn(notificationStore, 'addNotification')
    const chromeBtn = wrapper.find('[data-testid="copy-chrome-command"]')

    await chromeBtn.trigger('click')
    await chromeBtn.trigger('click')

    secondCopy.reject(new Error('Latest copy failed'))
    await flushMicrotasks()

    expect(chromeBtn.classes()).toContain('btn-primary')
    expect(chromeBtn.text()).toBe('Copy Chrome command')
    expect(addNotificationSpy).toHaveBeenCalledTimes(1)

    firstCopy.resolve()
    await flushAnnouncement()

    expect(chromeBtn.classes()).toContain('btn-primary')
    expect(chromeBtn.text()).toBe('Copy Chrome command')
    expect(wrapper.find('[role="status"]').text()).toBe('')
  })

  it('safely ignores in-flight clipboard settlement after component unmount', async () => {
    const pendingCopy = createDeferred()
    writeTextMock.mockReturnValueOnce(pendingCopy.promise)

    const wrapper = mountComponent()
    const notificationStore = useNotificationStore()
    const addNotificationSpy = vi.spyOn(notificationStore, 'addNotification')

    await wrapper.find('[data-testid="copy-chrome-command"]').trigger('click')
    wrapper.unmount()

    pendingCopy.reject(new Error('Settled after unmount'))
    await flushMicrotasks()

    expect(addNotificationSpy).not.toHaveBeenCalled()
  })

  it('clears and re-announces the live region on repeated copies of the same command', async () => {
    const wrapper = mountComponent()
    const chromeBtn = wrapper.find('[data-testid="copy-chrome-command"]')
    const statusEl = wrapper.find('[role="status"]')

    const observedTexts = []
    const observer = new MutationObserver(() => {
      observedTexts.push(statusEl.element.textContent)
    })
    observer.observe(statusEl.element, {
      characterData: true,
      childList: true,
      subtree: true
    })

    await chromeBtn.trigger('click')
    await flushAnnouncement()

    await chromeBtn.trigger('click')
    await flushMicrotasks()
    expect(statusEl.text()).toBe('')

    await vi.advanceTimersByTimeAsync(0)
    await nextTick()

    observer.disconnect()

    expect(observedTexts).toEqual(['chrome Copied!', '', 'chrome Copied!'])
  })

  it('prevents an older Chrome announcement from overwriting a newer Firefox announcement', async () => {
    const chromeCopy = createDeferred()
    const firefoxCopy = createDeferred()
    writeTextMock.mockReturnValueOnce(chromeCopy.promise).mockReturnValueOnce(firefoxCopy.promise)

    const wrapper = mountComponent()
    const chromeBtn = wrapper.find('[data-testid="copy-chrome-command"]')
    const firefoxBtn = wrapper.find('[data-testid="copy-firefox-command"]')

    await chromeBtn.trigger('click')
    await firefoxBtn.trigger('click')

    // Resolve Chrome so its announcement timer is scheduled, then resolve Firefox before the timer runs
    chromeCopy.resolve()
    await flushMicrotasks()
    firefoxCopy.resolve()
    await flushAnnouncement()

    expect(wrapper.find('[role="status"]').text()).toBe('firefox Copied!')
  })

  it('shows a single warning notification and no success feedback when clipboard copy fails', async () => {
    writeTextMock.mockRejectedValueOnce(new Error('Clipboard permission denied'))
    const wrapper = mountComponent()
    const notificationStore = useNotificationStore()
    const addNotificationSpy = vi.spyOn(notificationStore, 'addNotification')

    const chromeBtn = wrapper.find('[data-testid="copy-chrome-command"]')
    await chromeBtn.trigger('click')
    await flushMicrotasks()

    expect(chromeBtn.classes()).toContain('btn-primary')
    expect(chromeBtn.classes()).not.toContain('btn-success')
    expect(chromeBtn.text()).toBe('Copy Chrome command')
    expect(wrapper.find('[role="status"]').text()).toBe('')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(addNotificationSpy).toHaveBeenCalledTimes(1)
    expect(addNotificationSpy).toHaveBeenCalledWith(
      ['Copy failed', 'Select the command below and copy it manually.'],
      'warning'
    )
  })
})
