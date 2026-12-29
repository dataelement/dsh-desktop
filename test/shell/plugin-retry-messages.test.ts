import { expect, it } from 'vitest'
import { pluginRetryMessages } from '../../src/main/shell/plugin-retry-messages'
import { DESKTOP_LOCALES } from '../../src/shared/desktop-locale'

it('uses the active application language for both retry decisions', () => {
  expect(pluginRetryMessages('zh-CN', 'demo')).toMatchObject({
    retry: '确认重试', cancel: '取消', restart: '立即重启', later: '下次启动时生效'
  })
  expect(pluginRetryMessages('en-US', 'demo')).toMatchObject({
    retry: 'Retry', cancel: 'Cancel', restart: 'Restart now', later: 'Next launch'
  })
  expect(pluginRetryMessages('unknown', 'demo')).toEqual(pluginRetryMessages('en', 'demo'))
})

it.each(DESKTOP_LOCALES)('names the plugin and localizes both decisions in %s', locale => {
  const text = pluginRetryMessages(locale, 'qa-sample')
  for (const title of [text.question, text.saved, text.failed]) expect(title).toContain('qa-sample')
  if (locale !== 'en') {
    expect(text.cancel).not.toBe('Cancel')
    expect(text.restart).not.toBe('Restart now')
  }
})
