// The page side of scripts/e2e/python-isolation.mjs: a `python.run` request
// answered as the app answers the agent's, so the runner, its worker and
// whatever holds the worker are the app's own.
import { answerPythonRequest } from '@/lib/python/operations'

const ran = (args: Record<string, unknown>) =>
  answerPythonRequest({
    runId: 'run',
    requestRef: crypto.randomUUID(),
    operation: 'python.run',
    args,
    expectedRevision: 0,
  })

Object.assign(window, { python: ran })
