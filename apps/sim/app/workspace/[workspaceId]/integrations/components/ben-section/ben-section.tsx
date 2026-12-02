'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { IntegrationSection } from '@/app/workspace/[workspaceId]/integrations/components/integration-section'
import { SettingsResourceRow } from '@/app/workspace/[workspaceId]/settings/components/settings-resource-row'

/**
 * "Integrated with Ben": sample workflows that talk to Check with Ben (the app this Sim is embedded in).
 * Clicking one creates a copy in the current workspace and opens it. The workflows reach Check with Ben through
 * the CWB_URL and CWB_TOKEN environment variables, which Check with Ben saves in Sim when its Workflows page opens.
 */

type SubBlocks = Record<string, [type: string, value: unknown]>

interface BlockSpec {
  type: string
  name: string
  subBlocks: SubBlocks
}

interface BenSample {
  id: string
  title: string
  description: string
  inputs: { name: string; value: string }[]
  blocks: BlockSpec[]
}

/** crypto.randomUUID only exists on https/localhost; this Sim is served over plain http on the LAN. */
const uuid = () =>
  '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) =>
    (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16)
  )

const authHeader = () => [
  { id: uuid(), cells: { Key: 'Authorization', Value: 'Bearer {{CWB_TOKEN}}' } },
]

const BEN_SAMPLES: BenSample[] = [
  {
    id: 'ben-summary',
    title: 'Summarize and send to Ben',
    description:
      'Summarizes text with your local Qwen model, pushes the summary live to Check with Ben, and returns it.',
    inputs: [{ name: 'text', value: 'Paste an email or a clause here.' }],
    blocks: [
      {
        type: 'agent',
        name: 'Summarize',
        subBlocks: {
          messages: [
            'messages-input',
            [
              {
                role: 'system',
                content: 'Summarize the user text in one short sentence. Reply with the sentence only.',
              },
              { role: 'user', content: '<start.text>' },
            ],
          ],
          model: ['combobox', 'qwen3:14b'],
        },
      },
      {
        type: 'api',
        name: 'Notify Ben',
        subBlocks: {
          url: ['short-input', '{{CWB_URL}}/api/sim/events'],
          method: ['dropdown', 'POST'],
          headers: ['table', authHeader()],
          body: [
            'code',
            '{\n  "event": "summary",\n  "text": <start.text>,\n  "summary": <summarize.content>\n}',
          ],
        },
      },
      {
        type: 'response',
        name: 'Response',
        subBlocks: {
          dataMode: ['dropdown', 'json'],
          data: ['code', '{\n  "summary": <summarize.content>\n}'],
          status: ['short-input', '200'],
        },
      },
    ],
  },
  {
    id: 'ben-email',
    title: 'Email a teammate through Ben',
    description:
      "Sends an email over Check with Ben's mail server to a user of your Check with Ben account.",
    inputs: [
      { name: 'to', value: 'mitch@refind.email' },
      { name: 'subject', value: 'Hello from Sim' },
      { name: 'message', value: 'This email was sent by a Sim workflow through Check with Ben.' },
    ],
    blocks: [
      {
        type: 'api',
        name: 'Send Email',
        subBlocks: {
          url: ['short-input', '{{CWB_URL}}/api/sim/email'],
          method: ['dropdown', 'POST'],
          headers: ['table', authHeader()],
          body: [
            'code',
            '{\n  "to": <start.to>,\n  "subject": <start.subject>,\n  "text": <start.message>\n}',
          ],
        },
      },
      {
        type: 'response',
        name: 'Response',
        subBlocks: {
          dataMode: ['dropdown', 'json'],
          data: ['code', '<sendemail.data>'],
          status: ['short-input', '200'],
        },
      },
    ],
  },
]

async function requestJson(url: string, init?: RequestInit) {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  })
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${url} failed (${res.status})`)
  return res.json()
}

/** Creates the sample as a new workflow in the workspace and returns its id. */
async function createSampleWorkflow(workspaceId: string, sample: BenSample): Promise<string> {
  const created = await requestJson('/api/workflows', {
    method: 'POST',
    body: JSON.stringify({ name: sample.title, description: sample.description, workspaceId }),
  })
  const workflowId: string = created.id
  const startId: string = created.startBlockId
  const state = await requestJson(`/api/workflows/${workflowId}/state`)
  const blocks = state.blocks as Record<string, Record<string, any>>

  const start = blocks[startId]
  start.position = { x: 0, y: 0 }
  start.subBlocks.inputFormat.value = sample.inputs.map((input) => ({
    id: uuid(),
    name: input.name,
    type: 'string',
    value: input.value,
    collapsed: false,
  }))

  const order = [startId]
  sample.blocks.forEach((spec, i) => {
    const id = uuid()
    blocks[id] = {
      id,
      type: spec.type,
      name: spec.name,
      position: { x: 450 * (i + 1), y: 0 },
      enabled: true,
      horizontalHandles: true,
      advancedMode: false,
      errorEnabled: false,
      triggerMode: false,
      height: 0,
      subBlocks: Object.fromEntries(
        Object.entries(spec.subBlocks).map(([key, [type, value]]) => [key, { id: key, type, value }])
      ),
      outputs: {},
      data: {},
      locked: false,
    }
    order.push(id)
  })

  state.edges = order.slice(1).map((target, i) => ({
    id: uuid(),
    source: order[i],
    target,
    sourceHandle: 'source',
    targetHandle: 'target',
    type: 'default',
    data: {},
  }))

  await requestJson(`/api/workflows/${workflowId}/state`, {
    method: 'PUT',
    body: JSON.stringify(state),
  })
  return workflowId
}

export function BenTile() {
  return (
    <div
      aria-hidden
      className='flex size-[32px] items-center justify-center rounded-[8px] font-bold text-[15px] text-white'
      style={{ background: '#FF4F1A' }}
    >
      B
    </div>
  )
}

export function BenSection({ workspaceId }: { workspaceId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const addSample = async (sample: BenSample) => {
    if (busy) return
    setBusy(sample.id)
    setError(null)
    try {
      const workflowId = await createSampleWorkflow(workspaceId, sample)
      router.push(`/workspace/${workspaceId}/w/${workflowId}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the workflow')
      setBusy(null)
    }
  }

  return (
    <IntegrationSection
      label='Integrated with Ben'
      description='Sample workflows that work with Check with Ben. Click one to add a copy to this workspace and open it.'
    >
      {BEN_SAMPLES.map((sample) => (
        <SettingsResourceRow
          key={sample.id}
          iconVariant='custom'
          icon={<BenTile />}
          title={busy === sample.id ? `${sample.title} (adding…)` : sample.title}
          description={error && busy === null ? error : sample.description}
          onClick={() => void addSample(sample)}
          clickLabel={`Add ${sample.title} to this workspace`}
          navigable
          disabled={busy !== null}
        />
      ))}
    </IntegrationSection>
  )
}
