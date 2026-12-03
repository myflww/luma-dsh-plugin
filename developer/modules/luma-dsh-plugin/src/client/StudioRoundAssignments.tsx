import type { AgentJob, WorkRoom } from './agent-desk-api.ts'
import { mergeRoundAssignments, ROUND_ASSIGNMENT_LIMIT, STUDIO_PHASE_NAMES, type RoundAssignments } from '../shared/studio-workflow.ts'
import './StudioRoundAssignments.css'

const emptyAssignment = {task:'', deliverable:''}

export function cleanRoundAssignments(value: unknown, members: string[]): RoundAssignments | undefined {
  if (!value || typeof value !== 'object') return
  const source = value as Record<string, Partial<typeof emptyAssignment> | null>
  const result: RoundAssignments = {}
  for (const id of members) {
    const item = source[id]
    const task = typeof item?.task === 'string' ? item.task.trim().slice(0, ROUND_ASSIGNMENT_LIMIT) : ''
    const deliverable = typeof item?.deliverable === 'string' ? item.deliverable.trim().slice(0, ROUND_ASSIGNMENT_LIMIT) : ''
    if (task || deliverable) result[id] = {task, deliverable}
  }
  return Object.keys(result).length ? result : undefined
}

export function RoundAssignmentEditor({room, names, reviewer, assignments, change, disabled}: {
  room: WorkRoom; names: Record<string,string>; reviewer?: string | undefined
  assignments?: RoundAssignments | undefined; change(value: RoundAssignments): void; disabled: boolean
}) {
  return <details className="lumaRoundEditor"><summary>本轮分工</summary>
    <fieldset disabled={disabled} aria-label="填写本轮分工">
      {room.roleIds.map((id,index) => {
        const name = names[id] || id
        const item = assignments?.[id] ?? emptyAssignment
        const role = index === 0 ? '协调人' : id === reviewer ? '复核人' : ''
        function edit(field: keyof typeof item, text: string) {
          change({...assignments, [id]: {...item, [field]: text.slice(0, ROUND_ASSIGNMENT_LIMIT)}})
        }
        return <div className="lumaRoundMember" key={id}><header><strong>{name}</strong>{role && <small>{role}</small>}</header>
          {room.duties?.[id] && <p>默认职责 · {room.duties[id]}</p>}
          <label>子任务<textarea rows={2} aria-label={name+'的本轮子任务'} maxLength={ROUND_ASSIGNMENT_LIMIT} value={item.task}
            onChange={event => edit('task',event.target.value)}/></label>
          <label>预期交付<textarea rows={2} aria-label={name+'的本轮预期交付'} maxLength={ROUND_ASSIGNMENT_LIMIT} value={item.deliverable}
            onChange={event => edit('deliverable',event.target.value)}/></label></div>
      })}
    </fieldset>
  </details>
}

const stepLabels = {queued:'等待', running:'进行中', done:'完成', failed:'失败', cancelled:'已停止'}

export function StudioRoundProgress({job, names}: {job: AgentJob; names: Record<string,string>}) {
  if (job.mode !== 'team' || job.workflow !== 'studio') return null
  const members = [...new Set([...job.roleIds, ...job.steps.map(step => step.roleId)])]
  const assignments = mergeRoundAssignments(members, job.roundAssignments, job.plannedAssignments)
  return <details className="lumaRoundProgress"><summary>本轮分工与进度</summary>
    <div className="lumaRoundTable"><table aria-label="本轮分工与进度">
      <thead><tr>{['成员','子任务','预期交付','执行状态'].map(title => <th key={title} scope="col">{title}</th>)}</tr></thead>
      <tbody>{members.map(id => {
        const assignment = assignments[id]
        const steps = job.steps.filter(step => step.roleId === id)
        return <tr key={id}><th scope="row">{names[id] || id}</th>
          <td>{assignment?.task || '—'}</td>
          <td>{assignment?.deliverable || '—'}</td>
          <td>{steps.length ? steps.map((step,index) => <span key={index} className="lumaRoundStep" data-status={step.status}>
            {step.phase && STUDIO_PHASE_NAMES[step.phase]+' · '}{stepLabels[step.status]}</span>) : '暂无步骤'}</td></tr>
      })}</tbody>
    </table></div>
  </details>
}
