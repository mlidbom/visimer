import { expect, test as base } from '@playwright/test'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// A test that has a page of ours open. It fails when the page warns of something, or asks for something from the network.
export const testOf = (file: string) =>
  base.extend({
    page: async ({ page }, use) => {
      const problems: string[] = []
      page.on('console', (message) => {
        if (['warning', 'error'].includes(message.type())) problems.push(message.text())
      })
      page.on('pageerror', (error) => problems.push(error.message))
      page.on('request', (request) => {
        if (!/^(file|data|blob):/.test(request.url())) problems.push('Requested ' + request.url())
      })
      await page.goto(pathToFileURL(resolve(file)).href)
      await use(page)
      expect(problems).toEqual([])
    },
  })
