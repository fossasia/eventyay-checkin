import KioskLauncherInstructions from '@/components/Common/KioskLauncherInstructions.vue'
import i18n, { setLocale } from '@/i18n'
import { useNotificationStore } from '@/stores/notification'
import { buildChromeKioskCommand, buildFirefoxKioskCommand } from '@/utils/kioskLauncher'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
    await flushPromises()

    expect(writeTextMock).toHaveBeenCalledWith(buildChromeKioskCommand(targetUrl))
    expect(chromeBtn.classes()).toContain('btn-success')
    expect(chromeBtn.classes()).not.toContain('btn-primary')
    expect(chromeBtn.text()).toBe('Copied!')
    expect(chromeBtn.find('svg').exists()).toBe(true)

    expect(firefoxBtn.classes()).toContain('btn-primary')
    expect(firefoxBtn.text()).toBe('Copy Firefox command')
    expect(wrapper.find('[role="status"]').text()).toContain('Copied!')

    vi.advanceTimersByTime(2000)
    await flushPromises()

    expect(chromeBtn.classes()).toContain('btn-primary')
    expect(chromeBtn.text()).toBe('Copy Chrome command')
    expect(chromeBtn.find('svg').exists()).toBe(false)
  })

  it('copies Firefox command and keeps Chrome and Firefox copied states independent', async () => {
    const wrapper = mountComponent()
    const chromeBtn = wrapper.find('[data-testid="copy-chrome-command"]')
    const firefoxBtn = wrapper.find('[data-testid="copy-firefox-command"]')

    await chromeBtn.trigger('click')
    await flushPromises()

    vi.advanceTimersByTime(1000)
    await firefoxBtn.trigger('click')
    await flushPromises()

    expect(writeTextMock).toHaveBeenNthCalledWith(1, buildChromeKioskCommand(targetUrl))
    expect(writeTextMock).toHaveBeenNthCalledWith(2, buildFirefoxKioskCommand(targetUrl))
    expect(chromeBtn.classes()).toContain('btn-success')
    expect(firefoxBtn.classes()).toContain('btn-success')

    // At 2000ms total, Chrome resets while Firefox still has 1000ms remaining
    vi.advanceTimersByTime(1000)
    await flushPromises()

    expect(chromeBtn.classes()).toContain('btn-primary')
    expect(chromeBtn.text()).toBe('Copy Chrome command')
    expect(firefoxBtn.classes()).toContain('btn-success')
    expect(firefoxBtn.text()).toBe('Copied!')

    // At 3000ms total, Firefox resets too
    vi.advanceTimersByTime(1000)
    await flushPromises()

    expect(firefoxBtn.classes()).toContain('btn-primary')
    expect(firefoxBtn.text()).toBe('Copy Firefox command')
  })

  it('shows an error message and does not show success state when clipboard copy fails', async () => {
    writeTextMock.mockRejectedValueOnce(new Error('Clipboard permission denied'))
    const wrapper = mountComponent()
    const notificationStore = useNotificationStore()
    const addNotificationSpy = vi.spyOn(notificationStore, 'addNotification')

    const chromeBtn = wrapper.find('[data-testid="copy-chrome-command"]')
    await chromeBtn.trigger('click')
    await flushPromises()

    expect(chromeBtn.classes()).toContain('btn-primary')
    expect(chromeBtn.classes()).not.toContain('btn-success')
    expect(chromeBtn.text()).toBe('Copy Chrome command')
    expect(wrapper.find('[role="alert"]').text()).toContain('Copy failed')
    expect(addNotificationSpy).toHaveBeenCalledWith(
      ['Copy failed', 'Select the command below and copy it manually.'],
      'warning'
    )
  })
})
