'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { BenTile } from '@/app/workspace/[workspaceId]/integrations/components/ben-section'
import { IntegrationSection } from '@/app/workspace/[workspaceId]/integrations/components/integration-section'
import { SettingsResourceRow } from '@/app/workspace/[workspaceId]/settings/components/settings-resource-row'

/**
 * "Integrated with Ben" on the Skills tab: sample agent skills that work the way Check with Ben does.
 * Clicking one adds it to the workspace (or opens it if it's already there).
 */

interface BenSkill {
  name: string
  title: string
  description: string
  content: string
}

const BEN_SKILLS: BenSkill[] = [
  {
    name: 'check-with-ben',
    title: 'Check an email like Ben',
    description:
      'Reviews an email against your contracts, policies or price lists and quotes the clauses it touches, word for word.',
    content: `# Check an email like Ben

You review a business email the way Check with Ben does: you find the clauses in the provided documents that the email touches, and you quote them exactly.

## Inputs
- The email (sender, recipients, subject, body).
- The documents and rules that apply (contracts, policies, price lists), with their effective dates.

## How to check
1. Read the email and list every commitment, offer, price, discount, deadline or term it states or implies.
2. For each one, find the clause in the documents that governs it. When two documents conflict, the one with the newest effective date wins.
3. Quote the clause word for word. Never paraphrase inside the quote. If you can't find exact text, say so instead of quoting.
4. Decide the verdict:
   - none: the email touches nothing in the documents.
   - informational: it relates to a clause but changes nothing.
   - obligations_triggered: it starts an obligation (a notice period, an approval, a deadline).
   - potential_violation: it conflicts with a clause (a discount above the limit, terms that aren't allowed).

## Answer format
Return JSON:
{
  "relevance": "none | informational | obligations_triggered | potential_violation",
  "summary": "one sentence for the sender",
  "findings": [
    {
      "document": "document title",
      "section": "section number or name",
      "quote": "exact clause text",
      "severity": "high | medium | low",
      "explanation": "why this email touches it",
      "recommended_action": "what the sender should do"
    }
  ]
}

Ben flags clauses for review. He is not a lawyer and doesn't give legal advice; say so if asked.`,
  },
]

export function BenSkillsSection({
  workspaceId,
  existing,
}: {
  workspaceId: string
  existing: { id: string; name: string }[]
}) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const skillsHref = `/workspace/${workspaceId}/skills`

  const addSkill = async (skill: BenSkill) => {
    if (busy) return
    const found = existing.find((s) => s.name === skill.name)
    if (found) {
      router.push(`${skillsHref}/${found.id}`)
      return
    }
    setBusy(skill.name)
    setError(null)
    try {
      const res = await fetch('/api/skills', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          source: 'settings',
          skills: [{ name: skill.name, description: skill.description, content: skill.content }],
        }),
      })
      if (!res.ok) throw new Error(`Could not add the skill (${res.status})`)
      const body = await res.json()
      const created = (body.data as { id: string; name: string }[]).find((s) => s.name === skill.name)
      router.push(created ? `${skillsHref}/${created.id}` : skillsHref)
      if (!created) setBusy(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the skill')
      setBusy(null)
    }
  }

  return (
    <IntegrationSection
      label='Integrated with Ben'
      description='Sample skills that work the way Check with Ben does. Click one to add it to this workspace.'
    >
      {BEN_SKILLS.map((skill) => {
        const added = existing.some((s) => s.name === skill.name)
        return (
          <SettingsResourceRow
            key={skill.name}
            iconVariant='custom'
            icon={<BenTile />}
            title={busy === skill.name ? `${skill.title} (adding…)` : skill.title}
            description={
              error && busy === null ? error : added ? `Added. ${skill.description}` : skill.description
            }
            onClick={() => void addSkill(skill)}
            clickLabel={added ? `Open ${skill.title}` : `Add ${skill.title} to this workspace`}
            navigable
            disabled={busy !== null}
          />
        )
      })}
    </IntegrationSection>
  )
}
