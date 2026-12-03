/* eslint-disable no-console -- CLI output */
import process from 'node:process'
import { parseArgs } from 'node:util'
import { runMetrics } from '../metrics/metrics.js'

const { values } = parseArgs({
  options: {
    run: { type: 'string' },
    items: { type: 'string' },
  },
})

if (!values.run || !values.items) {
  console.error('用法：pnpm metrics --run <distill 的 run 目錄> --items <已填決定欄的項目總表>')
  process.exit(2)
}

runMetrics({ runDir: values.run, itemsPath: values.items })
  .then(({ report, exitCode }) => {
    console.log(report)
    process.exitCode = exitCode
  })
  .catch((err: Error) => {
    console.error(err.stack ?? err.message)
    process.exit(1)
  })
