import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { MessagesPage } from '../src/client/MessagesPage.tsx'
import { MESSAGE_CHARACTERS, type MessagesRuntime, type MessagesSnapshot } from '../src/client/messages-runtime.ts'
import { DEFAULT_MESSAGE_PREFERENCES } from '../src/messages-settings.ts'

beforeAll(() => { HTMLElement.prototype.scrollTo = () => {} })
afterEach(() => { cleanup(); localStorage.removeItem('luma.contacts.docked'); vi.useRealTimers(); vi.unstubAllGlobals() })

function openDesk(owned?: readonly string[], initial?: Partial<MessagesSnapshot>) {
  const role = MESSAGE_CHARACTERS[0]!
  let snapshot: MessagesSnapshot = { preferences: DEFAULT_MESSAGE_PREFERENCES, roleId: role.id, profile: role.profile,
    topics: [], messages: [], writable: true, pending: false, running: false, attention: false, hasMore: false, loading: false, ...initial }
  const listeners = new Set<() => void>()
  const send = vi.fn(), newTopic = vi.fn()
  const runtime = { getSnapshot: () => snapshot, send, newTopic,
    subscribe(listener: () => void) { listeners.add(listener); return () => listeners.delete(listener) },
    selectRole(id: string) {
      const next = MESSAGE_CHARACTERS.find(character => character.id === id)
      if (!next) return false
      if (id !== snapshot.roleId) {
        snapshot = { ...snapshot, roleId: id, profile: next.profile, running: false, sessionId: undefined, messages: [] }
        for (const listener of listeners) listener()
      }
      return true
    },
    setDraft(text: string) {
      snapshot = { ...snapshot, preferences: { ...snapshot.preferences, drafts: { [role.id]: text } } }
      for (const listener of listeners) listener()
    },
  } as unknown as MessagesRuntime
  const view = render(<MessagesPage runtime={runtime} unlockedEmployeeIds={owned} onOpenNative={() => {}} />)
  return { send, newTopic, visit(mode: 'chat' | 'task') {
    view.rerender(<MessagesPage runtime={runtime} employeeVisit={{ mode }} onOpenNative={() => {}} />)
  }, reopen() {
    view.rerender(<MessagesPage runtime={runtime} active={false} onOpenNative={() => {}} />)
    view.rerender(<MessagesPage runtime={runtime} active onOpenNative={() => {}} />)
  } }
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name, exact: true })
const draft = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: '发送给角色的消息' })
const stateResponse = (model: string) => Response.json({ ok: true, value: {
  roles: { shan: { baseUrl: '', model, hasKey: false } }, jobs: [], memories: {}, loveHouse: { available: false, connected: false },
} })
const outage = () => Response.json({ ok: false, error: '员工服务连接中断' }, { status: 503 })

it('sends private chat with Enter while preserving multiline drafts and IME confirmation', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => stateResponse('')))
  const desk = openDesk()
  await act(async () => {})
  const input = draft()
  const enter = (options: KeyboardEventInit = {}) => fireEvent.keyDown(input, { key: 'Enter', ...options })
  enter()
  expect(desk.send).not.toHaveBeenCalled()
  fireEvent.change(input, { target: { value: '第一行' } })
  expect(enter({ shiftKey: true })).toBe(true)
  fireEvent.change(input, { target: { value: '第一行\n第二行' } })
  fireEvent.compositionStart(input)
  expect(enter()).toBe(true)
  fireEvent.compositionEnd(input)
  expect(enter({ isComposing: true })).toBe(true)
  expect(enter({ keyCode: 229 })).toBe(true)
  expect(enter({ repeat: true })).toBe(false)
  expect(desk.send).not.toHaveBeenCalled()
  expect(input.value).toBe('第一行\n第二行')
  expect(enter()).toBe(false)
  expect(desk.send.mock.calls).toEqual([['chat']])
  enter({ ctrlKey: true })
  enter({ metaKey: true })
  expect(desk.send).toHaveBeenCalledTimes(3)
})

it('adds only selected Outlook headers as a removable private file, then sends it with the existing draft',async()=>{
  const sent:any[]=[], reads:string[]=[]
  const headers=['已选择的主题','未选择的主题'].map(subject=>({subject,sender:'测试来信',received:'2026-11-25T04:00:00Z',unread:true}))
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    if(url.endsWith('/outlookinbox')){
      reads.push(JSON.parse(String(init.body)).roleId)
      return Response.json({ok:true,value:{headers}})
    }
    if(url.endsWith('/run')){sent.push(JSON.parse(String(init.body)));return Response.json({ok:true,value:{}})}
    return stateResponse('secretary')
  }))
  openDesk(['shan'])
  await screen.findByRole('button',{name:'secretary',exact:true})
  fireEvent.change(draft(),{target:{value:'保留这句私聊草稿'}})
  async function attachOne() {
    const readsBeforeOpen=reads.length
    fireEvent.click(button('更多聊天操作'));fireEvent.click(button('选择 Outlook 邮件'))
    expect(reads).toHaveLength(readsBeforeOpen)
    fireEvent.click(button('读取最近 20 封'))
    fireEvent.click(await screen.findByRole('checkbox',{name:/^已选择的主题/}))
    fireEvent.click(button('将所选摘要加入草稿（1）'))
    expect(draft().value).toBe('保留这句私聊草稿')
  }
  await attachOne()
  expect(reads).toEqual(['shan']); expect(sent).toEqual([])
  fireEvent.click(button('移除 Outlook 邮件摘要.txt'))
  expect(screen.queryByRole('button',{name:'移除 Outlook 邮件摘要.txt'})).toBeNull()
  await attachOne()
  fireEvent.click(button('更多聊天操作'));fireEvent.click(button('协作交接'))
  expect(screen.getByText(/此邮件摘要已选给/)).toBeTruthy()
  expect(button('开始协作').disabled).toBe(true)
  fireEvent.click(button('返回聊天'))
  expect(sent).toEqual([])
  fireEvent.click(button('发送'))
  await vi.waitFor(()=>expect(sent).toHaveLength(1))
  expect(sent[0]).toMatchObject({mode:'chat',roleIds:['shan'],text:'保留这句私聊草稿',attachments:[{name:'Outlook 邮件摘要.txt',mediaType:'text/plain'}]})
  const attached=Buffer.from(sent[0].attachments[0].data,'base64').toString()
  expect(attached).toContain('测试来信 · 已选择的主题')
  expect(attached).not.toContain('未选择的主题')
})

it('adds a selected mail window to the editable draft and grants a single read only on dispatch',async()=>{
  const target={id:'b'.repeat(64),title:'收件箱',label:'收件箱 · Outlook'}
  const sent:{route:string;body:Record<string,unknown>}[]=[]
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const route=url.split('/').at(-1)!
    if(route==='desktoptargets')return Response.json({ok:true,value:{targets:[target]}})
    if(route==='run' || route==='readwindowtask'){
      sent.push({route,body:JSON.parse(String(init.body))})
      return Response.json({ok:true,value:{}})
    }
    return stateResponse('secretary')
  }))
  openDesk(['shan'])
  await screen.findByRole('button',{name:'secretary',exact:true})
  fireEvent.change(draft(),{target:{value:'保留已有的草稿'}})
  fireEvent.click(button('更多聊天操作'));fireEvent.click(button('整理邮件窗口'))
  await screen.findByRole('option',{name:target.label})
  const pick=screen.getByRole<HTMLSelectElement>('combobox',{name:'本次只读窗口'})
  expect(pick.value).toBe('')
  expect(button('加入任务草稿').disabled).toBe(true)
  fireEvent.change(pick,{target:{value:target.id}})
  fireEvent.change(screen.getByRole('combobox',{name:'整理方式'}),{target:{value:'排列处理顺序'}})
  fireEvent.click(button('加入任务草稿'))
  expect(draft().value).toMatch(/保留已有的草稿[\s\S]*优先级/)
  expect(screen.getByText('发送时只读一次 · '+target.label)).toBeTruthy()
  expect(sent).toEqual([])
  fireEvent.click(button('分配任务'))
  await vi.waitFor(()=>expect(screen.queryByText('发送时只读一次 · '+target.label)).toBeNull())
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({route:'readwindowtask',body:{mode:'task',roleIds:['shan'],readWindow:{id:target.id,title:target.title}}})
  expect(sent[0]!.body.desktopTargets).toBeUndefined()
})

it('assigns a private workspace window to a real single task, keeps it on retry and clears it after acknowledgement',async()=>{
  const id='a'.repeat(64), sent:any[]=[]
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const route=url.split('/').at(-1)!, body=JSON.parse(String(init.body))
    if(route==='desktoptargets')return Response.json({ok:true,value:{targets:[{id,title:'稿件',label:'编辑器 · 稿件',app:'编辑器',browser:false}]}})
    if(route==='desktoppreview')return Response.json({ok:true,value:{targetId:id,app:'编辑器',title:'稿件',capturedAt:1,image:{dataUrl:'data:image/png;base64,AAAA',width:120,height:80}}})
    if(route==='run'){sent.push(body);if(sent.length===1)throw Error('回复丢失');return Response.json({ok:true,value:{}})}
    return stateResponse('local-writer')
  }))
  openDesk(['shan'])
  await screen.findByRole('button',{name:'local-writer',exact:true})
  fireEvent.click(button('打开角色工作区'))
  await screen.findByRole('option',{name:'编辑器 · 稿件'})
  fireEvent.change(screen.getByLabelText('本机应用窗口'),{target:{value:id}})
  await screen.findByAltText('编辑器 · 稿件的实时窗口预览')
  fireEvent.click(button('用于本次派工'))
  fireEvent.change(draft(),{target:{value:'整理这份稿件'}})
  fireEvent.click(button('分配任务'))
  await screen.findByText('回复丢失')
  expect(sent[0]).toMatchObject({roleIds:['shan'],mode:'task',desktopTargets:{shan:id}})
  fireEvent.click(button('分配任务'))
  await vi.waitFor(()=>expect(draft().value).toBe(''))
  expect(sent[1]).toEqual(sent[0])
  expect(screen.queryByRole('button',{name:'移除本次窗口'})).toBeNull()
  fireEvent.change(draft(),{target:{value:'下一项只写文字'}})
  fireEvent.click(button('分配任务'))
  await vi.waitFor(()=>expect(sent).toHaveLength(3))
  expect(sent[2].desktopTargets).toBeUndefined()
})

it('offers model configuration when an unbound contact previews a window and keeps the native draft untouched',async()=>{
  const id='b'.repeat(64), sent:string[]=[]
  vi.stubGlobal('fetch',vi.fn(async(url:string)=>{
    const route=url.split('/').at(-1)!;sent.push(route)
    if(route==='desktoptargets')return Response.json({ok:true,value:{targets:[{id,title:'画板',label:'画板',app:'画板',browser:false}]}})
    if(route==='desktoppreview')return Response.json({ok:true,value:{targetId:id,capturedAt:1,image:{dataUrl:'data:image/png;base64,BBBB',width:1,height:1}}})
    return stateResponse('')
  }))
  openDesk(['shan']);await act(async()=>{})
  fireEvent.change(draft(),{target:{value:'保留我的草稿'}})
  fireEvent.click(button('打开角色工作区'))
  await screen.findByRole('option',{name:'画板'})
  fireEvent.change(screen.getByLabelText('本机应用窗口'),{target:{value:id}})
  expect(button('用于本次派工').disabled).toBe(true)
  expect(button('配置角色模型').disabled).toBe(false)
  expect(draft().value).toBe('保留我的草稿')
  expect(sent.includes('run')).toBe(false)
})

it('opens the studio from contacts, binds the chosen characters to a team, dispatches a round, and removes its work record',async()=>{
  const ids=['shan','lu-mi'], roles=Object.fromEntries(ids.map(id=>[id,{model:'model-'+id}]))
  const roomName='海图校对室', calls:{route:string;data:any}[]=[]
  const targetId='e'.repeat(64)
  let rooms:any[]=[], jobs:any[]=[]
  vi.stubGlobal('fetch',vi.fn(async(url:string,init:RequestInit)=>{
    const route=url.split('/').at(-1)!, data=JSON.parse(String(init.body))
    calls.push({route,data})
    if(route==='desktoptargets')return Response.json({ok:true,value:{targets:[{id:targetId,label:'地图校对',app:'Editor',title:'校对桌',browser:false}]}})
    if(route==='desktoppreview')return Response.json({ok:true,value:{targetId,capturedAt:123,image:{dataUrl:'data:image/png;base64,AAAA',width:1,height:1}}})
    if (route==='createroom') {
      rooms=[{...data,id:'room-persistent',createdAt:1}]
      return Response.json({ok:true,value:rooms[0]})
    }
    if (route==='run') jobs=[{...data,id:data.requestId,createdAt:2,status:'done',steps:[
      {phase:'review',roleId:'shan',status:'done',model:roles.shan.model,output:'海图已复核'},
    ]}]
    if(route==='deleterecord') {
      jobs=jobs.filter(record=>record.id!==data.id || record.topic!==data.roomId)
      return Response.json({ok:true,value:{ok:true,removed:{jobs:[data.id],letters:[]}}})
    }
    return Response.json({ok:true,value:{rooms,jobs,roles,memories:{},loveHouse:{available:false,connected:false}}})
  }))
  openDesk(ids)
  fireEvent.click(button('联系人'))
  fireEvent.click(await screen.findByRole('button',{name:'新建工作室'}))
  fireEvent.change(screen.getByLabelText('工作室名称'),{target:{value:roomName}})
  const other=MESSAGE_CHARACTERS.find(role=>role.id==='lu-mi')!
  fireEvent.click(screen.getByRole('checkbox',{name:other.name}))
  fireEvent.change(screen.getByLabelText(other.name+'的分工'),{target:{value:'核对坐标'}})
  fireEvent.click(button('创建工作室'))
  await screen.findByRole('heading',{name:roomName})
  fireEvent.click(button('成员与风格'))
  expect(screen.getByRole('dialog',{name:'成员与风格'})).toBeTruthy()
  expect(screen.getByText('核对坐标')).toBeTruthy()
  expect(screen.getByText(other.profile.personality)).toBeTruthy()
  fireEvent.keyDown(screen.getByRole('button',{name:'关闭成员与风格'}),{key:'Escape'})
  expect(screen.queryByRole('dialog',{name:'成员与风格'})).toBeNull()
  expect(calls.find(call=>call.route==='createroom')?.data).toMatchObject({workflow:'studio',roleIds:ids,duties:{'lu-mi':'核对坐标'}})
  fireEvent.click(button('打开角色工作区'))
  fireEvent.change(screen.getByLabelText('本次操作成员'),{target:{value:'lu-mi'}})
  await screen.findByRole('option',{name:'地图校对'})
  fireEvent.change(screen.getByLabelText('本机应用窗口'),{target:{value:targetId}})
  fireEvent.click(button('用于本次派工'))
  fireEvent.click(button('关闭角色工作区'))
  fireEvent.change(screen.getByRole('textbox',{name:'群消息'}),{target:{value:'复核航线'}})
  fireEvent.click(button('发送到群'))
  await screen.findByText('海图已复核')
  const submitted=calls.find(call=>call.route==='run')!.data
  expect(submitted).toMatchObject({topic:'room-persistent',workflow:'studio',roleIds:ids,mode:'team',desktopTargets:{'lu-mi':targetId}})
  expect(submitted.profiles['lu-mi'].personality).toBe(other.profile.personality)
  expect(submitted.profiles.shan.personality).not.toBe(other.profile.personality)
  fireEvent.click(button('更多回复操作'))
  fireEvent.click(button('管理这条任务'))
  expect(screen.getByText('选中的记录')).toBeTruthy()
  fireEvent.click(button('删除「复核航线」'))
  expect(calls.some(call=>call.route==='deleterecord')).toBe(false)
  fireEvent.click(button('永久删除'))
  await vi.waitFor(()=>expect(screen.queryByText('海图已复核')).toBeNull())
  expect(calls.find(call=>call.route==='deleterecord')?.data).toEqual({kind:'job',id:submitted.requestId,roomId:'room-persistent'})
})

it('keeps the selected conversation when a background room creation finishes', async () => {
  const roleIds = ['shan','lu-mi']
  const roles = Object.fromEntries(roleIds.map(id => [id,{model:'local'}]))
  const room = {id:'slow-create',name:'新工作室',roleIds,createdAt:1}
  const created = Promise.withResolvers<Response>()
  const rooms: typeof room[] = []
  vi.stubGlobal('fetch',vi.fn(async (url: string) => {
    if (url.endsWith('/createroom')) return created.promise
    return Response.json({ok:true,value:{roles,rooms,jobs:[],memories:{},loveHouse:{available:false,connected:false}}})
  }))
  openDesk(roleIds)
  fireEvent.click(button('联系人'))
  const directory = within(screen.getByRole('complementary',{name:'联系人与群聊'}))
  fireEvent.click(await directory.findByRole('button',{name:'新建工作室'}))
  fireEvent.click(screen.getByRole('checkbox',{name:'陆弥'}))
  fireEvent.click(button('创建工作室'))
  fireEvent.click(directory.getByRole('button',{name:/陆弥/}))
  rooms.push(room)
  await act(async () => { created.resolve(Response.json({ok:true,value:room})) })
  expect(await directory.findByRole('button',{name:/新工作室/})).toBeTruthy()
  expect(screen.queryByRole('textbox',{name:'群消息'})).toBeNull()
  fireEvent.click(button('写消息'))
  expect(document.activeElement).toBe(draft())
})

it('keeps the attachment menu open as the desktop service becomes ready', async () => {
  let finish!: (result: Response) => void
  vi.stubGlobal('fetch', () => new Promise<Response>(resolve => { finish = resolve }))
  openDesk(['shan'])
  fireEvent.click(button('更多聊天操作'))
  expect(button('添加图片或文件').disabled).toBe(true)
  await act(async () => { finish(stateResponse('')) })
  expect(button('添加图片或文件').disabled).toBe(false)
  expect(button('更多聊天操作').getAttribute('aria-expanded')).toBe('true')
})

it('selects and removes files and preserves attachment-only drafts until the host acknowledges submission', async () => {
  const calls: any[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/state')) return stateResponse('writer')
    calls.push(JSON.parse(String(init.body)))
    return calls.length === 1 ? Response.json({ok:false,error:'请重试本次提交'}, {status:400}) : Response.json({ok:true,value:{}})
  }))
  openDesk(['shan'])
  await act(async () => {})
  const plus = button('更多聊天操作')
  expect(screen.queryByRole('button', {name:'添加图片或文件'})).toBeNull()
  fireEvent.click(plus)
  expect(document.activeElement).toBe(button('添加图片或文件'))
  fireEvent.keyDown(document.activeElement!, {key:'Escape'})
  expect(plus.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(plus)
  fireEvent.click(plus)
  const input = screen.getByLabelText<HTMLInputElement>('选择图片或文件')
  const openPicker = vi.spyOn(input, 'click')
  fireEvent.click(button('添加图片或文件'))
  expect(openPicker).toHaveBeenCalledOnce()
  expect(screen.queryByRole('button', {name:'添加图片或文件'})).toBeNull()
  expect(screen.queryByRole('list', {name:'待发送附件'})).toBeNull()
  const file = new File(['题目：今天的菜单'],'题目.txt',{type:'text/plain'})
  fireEvent.change(input, {target:{files:[file]}})
  expect(button('发送').disabled).toBe(false)
  fireEvent.click(button('移除 题目.txt'))
  expect(button('发送').disabled).toBe(true)
  fireEvent.change(input, {target:{files:[file]}})
  fireEvent.click(button('发送'))
  await screen.findByText('请重试本次提交')
  expect(button('移除 题目.txt')).toBeTruthy()
  fireEvent.click(button('发送'))
  await vi.waitFor(() => expect(screen.queryByRole('button',{name:'移除 题目.txt'})).toBeNull())
  expect(calls.map(call => call.requestId)).toEqual([calls[0].requestId,calls[0].requestId])
  expect(Buffer.from(calls[1].attachments[0].data,'base64').toString()).toBe('题目：今天的菜单')
})

it('keeps room attachments in their own composer and sends them only to the selected group member', async () => {
  const room = {id:'room-attachments',name:'周报小组',roleIds:['shan','lu-mi'],createdAt:1}
  const roles = Object.fromEntries(room.roleIds.map(id => [id,{model:'local'}]))
  const calls: any[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith('/run')) calls.push(JSON.parse(String(init.body)))
    return Response.json({ok:true,value:{roles,rooms:[room],jobs:[],memories:{},loveHouse:{available:false,connected:false}}})
  }))
  openDesk(room.roleIds)
  fireEvent.click(button('联系人'))
  const group = await screen.findByRole('button',{name:/周报小组/})
  fireEvent.click(group)
  const file = new File(['会议议程'],'会议.md',{type:'text/markdown'})
  expect(screen.queryByRole('button', {name:'添加图片或文件'})).toBeNull()
  fireEvent.click(button('更多聊天操作'))
  const input = screen.getByLabelText<HTMLInputElement>('选择图片或文件')
  const openPicker = vi.spyOn(input,'click')
  fireEvent.click(button('添加图片或文件'))
  expect(openPicker).toHaveBeenCalledOnce()
  fireEvent.change(input,{target:{files:[file]}})
  fireEvent.click(button('返回私聊'))
  expect(screen.queryByRole('button',{name:'移除 会议.md'})).toBeNull()
  fireEvent.click(within(screen.getByRole('complementary',{name:'联系人与群聊'})).getByRole('button',{name:/周报小组/}))
  expect(button('移除 会议.md')).toBeTruthy()
  fireEvent.click(screen.getByRole('button',{name:/^工作室能力，当前/}))
  fireEvent.click(button('点名聊天'))
  fireEvent.click(within(screen.getByRole('dialog',{name:'点名聊天'})).getByRole('button',{name:MESSAGE_CHARACTERS.find(role=>role.id==='lu-mi')!.name,exact:true}))
  fireEvent.click(button('发送到群'))
  await vi.waitFor(() => expect(calls).toHaveLength(1))
  expect(calls[0]).toMatchObject({topic:room.id,roleIds:['lu-mi'],mode:'chat',text:''})
  expect(Buffer.from(calls[0].attachments[0].data,'base64').toString()).toBe('会议议程')
})

it('keeps contacts docked when switching rooms and restores each unsent draft',async()=>{
  const ids=['shan','lu-mi']
  const roles=Object.fromEntries(ids.map(id=>[id,{model:'desk-'+id}]))
  const rooms=['第一间工作室','第二间工作室'].map((name,i)=>({id:'drawer-draft-'+i,name,roleIds:ids,createdAt:1}))
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({ok:true,value:{roles,rooms,jobs:[],memories:{},loveHouse:{available:false,connected:false}}})))
  openDesk(ids)
  fireEvent.click(button('联系人'))
  const directory = screen.getByRole('complementary',{name:'联系人与群聊'})
  async function enter(index:number) {
    fireEvent.click(await within(directory).findByRole('button',{name:new RegExp(rooms[index]!.name)}))
    expect(screen.getByRole('complementary',{name:'联系人与群聊'})).toBe(directory)
    return screen.getByRole<HTMLTextAreaElement>('textbox',{name:'群消息'})
  }
  fireEvent.change(await enter(0),{target:{value:'待核对海图'}})
  const second=await enter(1)
  expect(second.value).toBe('')
  fireEvent.change(second,{target:{value:'周五碰面'}})
  expect((await enter(0)).value).toBe('待核对海图')
  expect((await enter(1)).value).toBe('周五碰面')
  cleanup()
  openDesk(ids)
  expect(screen.getByRole('complementary',{name:'联系人与群聊'})).toBeTruthy()
  fireEvent.click(button('收起联系人'))
  expect(document.activeElement).toBe(button('联系人'))
  cleanup()
  openDesk(ids)
  expect(screen.queryByRole('complementary',{name:'联系人与群聊'})).toBeNull()
})

it('uses a temporary directory in narrow windows without losing the desktop preference', async () => {
  const room = {id:'compact-list',name:'夜间工作室',roleIds:['shan','lu-mi'],createdAt:1}
  const roles = Object.fromEntries(room.roleIds.map(id => [id,{model:'local'}]))
  vi.stubGlobal('fetch',vi.fn(async () => Response.json({ok:true,value:{roles,rooms:[room],jobs:[],memories:{},loveHouse:{connected:false,available:false}}})))
  openDesk(room.roleIds)
  fireEvent.click(button('联系人'))
  vi.stubGlobal('innerWidth',390)
  fireEvent(window,new Event('resize'))
  expect(screen.queryByRole('complementary',{name:'联系人与群聊'})).toBeNull()
  fireEvent.click(button('联系人'))
  const drawer=screen.getByRole('dialog',{name:'联系人与群聊'})
  fireEvent.click(await within(drawer).findByRole('button',{name:/夜间工作室/}))
  expect(screen.queryByRole('dialog',{name:'联系人与群聊'})).toBeNull()
  expect(screen.getByRole('textbox',{name:'群消息'})).toBeTruthy()
  vi.stubGlobal('innerWidth',1100)
  fireEvent(window,new Event('resize'))
  expect(screen.getByRole('complementary',{name:'联系人与群聊'})).toBeTruthy()
})

it('opens the bedroom task shortcut on single assignment, and an office visit returns the same employee to normal chat', async () => {
  vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(stateResponse(''))))
  const desk = openDesk()
  await act(async () => {})
  expect(screen.getByText('一对一聊天')).toBeTruthy()
  desk.visit('task')
  expect(button('返回聊天')).toBeTruthy()
  expect(screen.queryByRole('button', {name:'添加图片或文件'})).toBeNull()
  fireEvent.click(button('更多聊天操作'))
  expect(button('添加图片或文件').disabled).toBe(false)
  fireEvent.pointerDown(draft())
  expect(screen.queryByRole('button', {name:'添加图片或文件'})).toBeNull()
  fireEvent.change(draft(), { target: { value:'草拟工作清单' } })
  fireEvent.click(button('分配任务'))
  expect(desk.send).toHaveBeenCalledWith('task')
  desk.visit('chat')
  expect(screen.queryByRole('button', {name:'返回聊天'})).toBeNull()
  expect(draft().value).toBe('草拟工作清单')
})

it('keeps the draft until the user picks DSH, then uses native chat and tasks through an outage and recovery', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(outage()).mockResolvedValueOnce(stateResponse('writer'))
  vi.stubGlobal('fetch', fetcher)
  const desk = openDesk()
  await screen.findByText('员工服务连接中断')
  fireEvent.change(draft(), { target: { value: '保留这段草稿' } })
  expect(button('发送').disabled).toBe(true)
  fireEvent.submit(draft().form!)
  expect(desk.send).not.toHaveBeenCalled()
  fireEvent.click(button('使用 DSH 会话'))
  fireEvent.click(button('发送'))
  fireEvent.click(button('更多聊天操作'))
  fireEvent.click(button('单人派工'))
  fireEvent.click(button('分配任务'))
  expect(desk.send.mock.calls).toEqual([['chat'], ['task']])
  fireEvent.click(button('更多聊天操作'))
  fireEvent.click(button('协作交接'))
  fireEvent.click(screen.getByRole('checkbox', { name: '白霜命' }))
  expect(button('开始协作').disabled).toBe(true)
  await act(async () => fireEvent.click(button('重试员工服务')))
  expect(screen.queryByText('员工服务连接中断')).toBeNull()
  fireEvent.click(button('更多聊天操作'))
  fireEvent.click(button('聊天'))
  fireEvent.click(button('聊天设置'))
  fireEvent.click(button('新对话'))
  fireEvent.click(button('关闭聊天设置'))
  fireEvent.click(button('发送'))
  expect(desk.newTopic).toHaveBeenCalledOnce()
  expect(desk.send.mock.calls.at(-1)).toEqual(['chat'])
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/luma-agents/state','/luma-agents/state','/luma-agents/cloudstate'])
})

it('can select DSH while the initial service lookup is pending and keeps it when the lookup finishes', async () => {
  vi.useFakeTimers()
  let complete!: (response: Response) => void
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(resolve => { complete = resolve })))
  const desk = openDesk()
  expect(screen.queryByText('使用 DSH 会话')).toBeNull()
  await act(async () => vi.advanceTimersByTimeAsync(3001))
  fireEvent.change(draft(), { target: { value: '回复测试' } })
  expect(button('发送').disabled).toBe(true)
  fireEvent.click(button('使用 DSH 会话'))
  fireEvent.click(button('发送'))
  await act(async () => complete(stateResponse('configured-independent-model')))
  fireEvent.click(button('聊天设置'))
  expect(screen.getByRole<HTMLSelectElement>('combobox', { name: '历史对话' }).value).toBe('native:')
  expect(desk.send).toHaveBeenCalledWith('chat')
})

it('keeps an independent draft and request ID after a lost response; removing its service never redirects to DSH', async () => {
  const runs: { requestId: string; text: string }[] = []
  let model = 'writer'
  let online = true
  vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
    if (url.endsWith('/run')) {
      runs.push(JSON.parse(String(options.body)))
      if (runs.length === 1) throw Error('响应已断开')
      return Response.json({ ok: true, value: {} })
    }
    return online ? stateResponse(model) : outage()
  }))
  const desk = openDesk()
  await act(async () => {})
  fireEvent.change(draft(), { target: { value: '交付工作' } })
  fireEvent.click(button('发送'))
  await screen.findByText('响应已断开')
  expect(draft().value).toBe('交付工作')

  online = false
  desk.reopen()
  await screen.findByText('员工服务连接中断')
  expect(button('发送').disabled).toBe(true)
  fireEvent.submit(draft().form!)
  expect(runs).toHaveLength(1)
  online = true
  await act(async () => fireEvent.click(button('重试员工服务')))
  await act(async () => fireEvent.click(button('发送')))
  expect(runs).toHaveLength(2)
  expect(runs[1]).toEqual(runs[0])
  expect(draft().value).toBe('')

  model = ''
  desk.reopen()
  await screen.findByText(/这段工作记录使用独立服务/u)
  fireEvent.change(draft(), { target: { value: '留待恢复' } })
  fireEvent.submit(draft().form!)
  expect(button('发送').disabled).toBe(true)
  expect(desk.send).not.toHaveBeenCalled()
  expect(runs).toHaveLength(2)
})

it('shows recent private messages in the contact list and keeps role settings and work actions behind their own buttons', async () => {
  const snapshot = {roles:{shan:{model:'private-model'}}, jobs:[{id:'msg',roleIds:['shan'],topic:'desk-shan',mode:'chat',text:'今晚见',createdAt:100,status:'done',steps:[{roleId:'shan',status:'done',output:'晚上见呀'}]}],
    previews:{shan:{text:'晚上见呀',time:100}}, rooms:[], memories:{}, loveHouse:{connected:false,available:false}}
  vi.stubGlobal('fetch', vi.fn(async (url:string) => Response.json({ok:true,value:url.endsWith('/memory') ? {entries:[]} : snapshot})))
  openDesk(['shan'])
  await screen.findByText('晚上见呀', { selector:'.lumaMessageBubble.is-assistant p' })
  expect(screen.queryByRole('complementary',{name:'联系人与群聊'})).toBeNull()
  fireEvent.click(button('联系人'))
  const search=screen.getByRole('searchbox',{name:'搜索联系人或群聊'})
  expect(document.activeElement).toBe(search)
  expect(screen.getByText('晚上见呀', {selector:'.lumaContactPreview small'})).toBeTruthy()
  fireEvent.keyDown(search,{key:'Escape'})
  await vi.waitFor(()=>expect(document.activeElement).toBe(button('联系人')))
  expect(screen.getByText('今晚见', {selector:'.lumaMessageBubble.is-user p'})).toBeTruthy()
  expect(screen.queryByText('白霜命')).toBeNull()
  expect(screen.queryByText('人格设定')).toBeNull()
  expect(screen.queryByText('API 服务')).toBeNull()
  expect(screen.queryByText('协作交接')).toBeNull()
  fireEvent.click(button('聊天设置'))
  fireEvent.click(button('记忆库'))
  expect(screen.getByRole('heading',{name:'端木嫣的记忆库'})).toBeTruthy()
  fireEvent.click(button('关闭记忆库'))
  fireEvent.click(button('更多聊天操作'))
  expect(button('邀请伙伴组群')).toBeTruthy()
})

it('filters active conversations by owner and room, opening the newest active topic instead of the last finished topic', async () => {
  const roleIds = ['shan', 'lu-mi']
  const rooms = [
    {id:'team',name:'校对组',roleIds,createdAt:1},
    {id:'hidden',name:'其他组',roleIds:['shan','grok'],createdAt:1},
  ]
  const job = (id:string, topic:string, owner:string, status:string, createdAt:number) =>
    ({id,topic,roleIds:[owner],status,createdAt,mode:'task',text:id,steps:[]})
  const jobs = [
    job('正在校对','team','shan','running',7),
    job('较新的后台任务','background','lu-mi','running',5),
    job('较早的后台任务','earlier','lu-mi','queued',3),
    job('已交付','finished','lu-mi','done',9),
    job('不可见的任务','hidden','shan','running',10),
  ]
  const state = {rooms,jobs,roles:{shan:{model:'local'},'lu-mi':{model:'local'}},memories:{},loveHouse:{available:false,connected:false}}
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({ok:true,value:state})))
  openDesk(roleIds,{preferences:{...DEFAULT_MESSAGE_PREFERENCES,drafts:{'lu-mi':'留给陆弥的草稿'}}})
  const directory = () => within(screen.getByRole('complementary',{name:'联系人与群聊'}))
  fireEvent.click(button('联系人'))
  expect((await directory().findByTitle('草稿')).textContent).toContain('留给陆弥的草稿')
  fireEvent.click(directory().getByRole('button',{name:/陆弥/}))
  expect(screen.getByText('已交付',{selector:'.lumaDeskRequest'})).toBeTruthy()
  fireEvent.click(directory().getByRole('button',{name:/进行中.*2/}))
  expect(directory().getByText('执行中 · 较新的后台任务')).toBeTruthy()
  expect(directory().queryByTitle('草稿')).toBeNull()
  expect(directory().queryByRole('button',{name:/端木嫣/})).toBeNull()
  expect(directory().queryByText('其他组')).toBeNull()
  fireEvent.click(directory().getByRole('button',{name:/校对组/}))
  expect(screen.getByRole('textbox',{name:'群消息'})).toBeTruthy()
  const search = directory().getByRole('searchbox')
  fireEvent.change(search,{target:{value:'陆弥'}})
  expect(directory().queryByRole('button',{name:/校对组/})).toBeNull()
  fireEvent.click(directory().getByRole('button',{name:/陆弥/}))
  expect(screen.getByText('较新的后台任务',{selector:'.lumaDeskRequest'})).toBeTruthy()
  expect(screen.queryByText('较早的后台任务',{selector:'.lumaDeskRequest'})).toBeNull()
})

it('links a known running native session even when a local topic was selected', async () => {
  const state = {rooms:[],jobs:[{id:'local',topic:'local',roleIds:['shan'],status:'done',createdAt:3,mode:'task',text:'上次私聊',steps:[]}],
    roles:{shan:{model:'local'}},memories:{},loveHouse:{available:false,connected:false}}
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({ok:true,value:state})))
  openDesk(['shan','lu-mi'], {sessionId:'session-shan' as never,running:true,messages:[{id:'m',role:'user',text:'原生对话内容'}]})
  await screen.findByText('上次私聊',{selector:'.lumaDeskRequest'})
  const directory = () => within(screen.getByRole('complementary',{name:'联系人与群聊'}))
  fireEvent.click(button('联系人'))
  fireEvent.click(directory().getByRole('button',{name:/进行中.*1/}))
  expect(directory().queryByRole('button',{name:/陆弥/})).toBeNull()
  fireEvent.click(directory().getByRole('button',{name:/DSH 正在回复/}))
  expect(screen.getByText('原生对话内容',{selector:'.lumaMessageBubble p'})).toBeTruthy()
})
