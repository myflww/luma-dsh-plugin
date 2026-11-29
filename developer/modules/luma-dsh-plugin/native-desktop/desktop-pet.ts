import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createOfficeClockPolicy } from '../../../overlays/deepseek-harness/luma-full/files/packages/client/ui-brand-official/src/office-time/domain/timePolicy.ts'

interface Strip { path:string;gaitPath:string;frameWidth:number;frameHeight:number;frameCount:number;frameDurationsMs?:number[] }
interface PoseStrip { path:string;cell:number[];count:number;columns:number;foot:number[];grip:number[];figureHeight:number;eyes:number[][];idleDurationsMs:number[];gestures?:{path:string};look?:{path:string;eyesPath:string};pickups?:{path:string};layers?:{path:string} }
declare const __LUMA_PET_ART__: Record<string,{strips:Record<string,Strip>;poses:PoseStrip;sleep:string;sleepMirror:boolean;sleepAngle:number}>
export type DesktopPetCalendar=Pick<NonNullable<Parameters<typeof createOfficeClockPolicy>[0]>,'calendar'|'officialCalendarCache'>
export function desktopPetPeriod(date=new Date(), calendar:DesktopPetCalendar={}) {
  const policy=createOfficeClockPolicy({date,...calendar})
  return policy.bedtime?'night':policy.attendancePeriod==='lunch'?'lunch':'day'
}
export const desktopPetBedtime=(date=new Date())=>desktopPetPeriod(date)==='night'
type PetMode = 'field'|'peeking'|'hidden-edge'
type PetActivity = 'awake'|'greeting'|'lunch'|'sleepy'|'settling'|'dozing'
type PetState = {roleId:string;skinId:string|null;mode:PetMode;side:'left'|'right'|'top'|'bottom'|null;activity:PetActivity}
interface Pet {process:ChildProcessWithoutNullStreams;state:PetState;closed:Promise<void>;slot:number;windowId?:number;reduceMotion:boolean;requestedSkin:string|null;retrySkinAt:number}
export interface PetFileConversation {
  drop(roleId:string,paths:readonly string[]):Promise<{topic:string;text:string}>
  reply(roleId:string,topic:string,text:string):Promise<string>
}

export function desktopPets(directory:string, unlocked:()=>readonly string[], skin:(role:string)=>string|undefined, readCalendar:()=>DesktopPetCalendar=()=>({}), files?:PetFileConversation) {
  const pets = new Map<string,Pet>()
  const supported = process.platform === 'win32'
  let disposed=false
  let queue:Promise<unknown>=Promise.resolve()
  function config(role:string) {
    const selected=skin(role) ?? null
    const variant=selected || role==='gemini' || role==='grok' ? 'v1' : 'base'
    const key=role+'-'+variant
    const source=__LUMA_PET_ART__[key]
    if (!source) throw Error('缺少该伙伴的桌宠素材。')
    const assetPath=(p:string)=>join(directory,'../public',p)
    return {skinId:selected, strips:Object.fromEntries(Object.entries(source.strips).map(([dir,strip])=>
      [dir,{...strip,path:assetPath(strip.path),gaitPath:assetPath(strip.gaitPath)}])),
      poses:{...source.poses,path:assetPath(source.poses.path),gestures:source.poses.gestures && {
        ...source.poses.gestures,path:assetPath(source.poses.gestures.path)},look:source.poses.look && {
        ...source.poses.look,path:assetPath(source.poses.look.path),eyesPath:assetPath(source.poses.look.eyesPath)},
        pickups:source.poses.pickups && {...source.poses.pickups,path:assetPath(source.poses.pickups.path)},
        layers:source.poses.layers && {...source.poses.layers,path:assetPath(source.poses.layers.path)}},
      sleep:role==='lu-mi'?join(directory,'pet-art','ledge',key+'.png'):assetPath(source.sleep),
      sleepAngle:role==='lu-mi'?0:source.sleepAngle,sleepMirror:role==='lu-mi'?false:source.sleepMirror,
      peek:join(directory,'pet-art',key+'.png'),ledge:join(directory,'pet-art','ledge',key+'.png'),
      bottomPeek:join(directory,'pet-art','bottom',key+'.png'),
      bottomSleep:role==='lu-mi'?join(directory,'pet-art','bottom-night',key+'.png'):undefined,
      sleepyPose:join(directory,'pet-art','drowsy',key+'.png'),greet:join(directory,'pet-art','greet',key+'.png'),
      performance:join(directory,'pet-art','performance',key+'.png'),
      lunchPose:join(directory,'pet-art','lunch',key+'.png')}
  }
  function command(pet:Pet, message:object) {
    if (pet.process.stdin.writable && !pet.process.stdin.destroyed) pet.process.stdin.write(JSON.stringify(message)+'\n')
  }
  function neighbors(self:Pet) {
    return [...pets.values()].flatMap(pet=>pet!==self && pet.windowId?[pet.windowId]:[])
  }
  function shareWindows() {
    for(const pet of pets.values())if(pet.windowId)command(pet,{action:'peers',peers:neighbors(pet)})
  }
  async function closePet(pet:Pet) {
    command(pet,{action:'quit'})
    pet.process.stdin.end()
    const timer=setTimeout(()=>pet.process.kill(),2000)
    try { await pet.closed } finally { clearTimeout(timer) }
  }
  async function open(role:string, atCursor:boolean, reduceMotion:boolean) {
    const existing=pets.get(role)
    if(existing&&(existing.process.exitCode!==null||existing.process.stdin.writableEnded))await existing.closed
    else if(existing) {
      existing.reduceMotion=reduceMotion
      command(existing,{action:'show',atCursor,reduceMotion})
      return
    }
    if(disposed) throw Error('桌宠服务已关闭。')
    const art=config(role)
    const child=spawn(join(directory,'DesktopPet.exe'),[],{stdio:'pipe',windowsHide:true})
    const closed=new Promise<void>(resolve=>{child.once('close',()=>resolve())})
    const occupied=new Set([...pets.values()].map(pet=>pet.slot))
    let slot=0
    while(occupied.has(slot))slot++
    const pet:Pet={process:child,state:{roleId:role,skinId:art.skinId,mode:'field',side:null,activity:'awake'},closed,slot,reduceMotion,
      requestedSkin:art.skinId,retrySkinAt:0}
    child.stdin.on('error',()=>{})
    child.stderr.resume()
    pets.set(role,pet)
    void closed.then(()=>{if(pets.get(role)===pet){pets.delete(role);shareWindows()}})
    const lines=createInterface({input:child.stdout})
    let fileBusy=false
    let fileTopic:string|undefined
    async function fileEvent(event:Record<string,unknown>) {
      const requestId=event.requestId
      if(typeof requestId!=='string' || !/^[a-f0-9]{32}$/i.test(requestId))return
      const report=(result:object)=>{
        if(!disposed && pets.get(role)===pet)command(pet,{action:'fileResult',requestId,...result})
      }
      if(fileBusy){report({error:'上一份文件还在处理中，请稍后再试。'});return}
      fileBusy=true
      try {
        if(!files || disposed || !unlocked().includes(role))throw Error('目前无法使用这位伙伴的文件对话。')
        if(event.kind==='fileDrop'){
          const paths=event.paths
          if(!Array.isArray(paths) || !paths.length || paths.length>4 ||
             !paths.every(path=>typeof path==='string' && path.length>0 && path.length<=32767))throw Error('请一次交给我一至四个文件。')
          const result=await files.drop(role,paths)
          fileTopic=result.topic
          report(result)
        }else{
          if(!fileTopic || event.topic!==fileTopic || typeof event.text!=='string' ||
             !event.text.trim() || event.text.length>4000)throw Error('这次回复未能关联到当前文件。')
          report({topic:fileTopic,text:await files.reply(role,fileTopic,event.text.trim())})
        }
      }catch(error){report({error:error instanceof Error?error.message:'文件对话暂时无法完成。'})}
      finally{fileBusy=false}
    }
    try {
      await new Promise<void>((ok,no)=>{
        const timer=setTimeout(()=>no(Error('桌宠窗口启动超时。')),25000)
        const fail=()=>{clearTimeout(timer);no(Error('桌宠窗口已关闭，或桌宠素材加载失败。'))}
        child.once('error',fail)
        child.once('close',fail)
        lines.on('line',line=>{
          try {
            const event=JSON.parse(line.replace(/^\uFEFF/, ''))
            if(event?.kind==='fileDrop' || event?.kind==='fileReply'){void fileEvent(event);return}
            if(!['field','peeking','hidden-edge'].includes(event.mode))return
            pet.state={...pet.state,mode:event.mode,side:['left','right','top','bottom'].includes(event.side)?event.side:null,
              skinId:event.skinId===null||event.skinId===pet.requestedSkin?event.skinId:pet.state.skinId,
              activity:['greeting','lunch','sleepy','settling','dozing'].includes(event.activity)?event.activity:'awake'}
            if(Number.isSafeInteger(event.windowId)&&event.windowId>0&&event.windowId!==pet.windowId) {
              pet.windowId=event.windowId;shareWindows()
            }
            clearTimeout(timer);ok()
          } catch {}
        })
        const period=desktopPetPeriod(new Date(),readCalendar())
        command(pet,{action:'open',roleId:role,...art,atCursor,reduceMotion,asleep:period==='night',lunch:period==='lunch',nightSlot:slot,peers:neighbors(pet)})
      })
    } catch(error) { await closePet(pet);throw error }
  }
  async function request(body:Record<string,unknown>) {
    if(disposed) throw Error('桌宠服务已关闭。')
    if(pets.size)syncPeriod()
    const roles=unlocked()
    for(const [role,pet] of pets) {
      if(!roles.includes(role)) {await closePet(pet);continue}
      if(body.action==='status'&&typeof body.reduceMotion==='boolean'&&pet.reduceMotion!==body.reduceMotion){
        pet.reduceMotion=body.reduceMotion;command(pet,{action:'motion',reduceMotion:pet.reduceMotion})
      }
      const desired=skin(role)??null
      if(desired!==pet.requestedSkin || desired!==pet.state.skinId&&Date.now()>=pet.retrySkinAt) {
        const art=config(role)
        command(pet,{action:'outfit',...art})
        pet.requestedSkin=art.skinId;pet.retrySkinAt=Date.now()+30000
      }
    }
    if(body.action!=='status') {
      if(!supported)throw Error('桌宠需要 Windows 桌面版 DSH。')
      if(typeof body.roleId!=='string' || !roles.includes(body.roleId))throw Error('请先邀请这位伙伴。')
      if(body.action==='open') await open(body.roleId,body.atCursor===true,body.reduceMotion===true)
      else if(body.action==='recall') {const pet=pets.get(body.roleId);if(pet)await closePet(pet)}
      else throw Error('未知的桌宠操作。')
    }
    return {supported,pets:Array.from(pets.values(),pet=>({...pet.state}))}
  }
  let lastPeriod=desktopPetPeriod(new Date(),readCalendar())
  function syncPeriod(){
    const period=desktopPetPeriod(new Date(),readCalendar())
    if(period!==lastPeriod)for(const pet of pets.values())command(pet,{action:'clock',asleep:period==='night',lunch:period==='lunch'})
    lastPeriod=period
  }
  let minute=Math.floor(Date.now()/60000)
  const clock=setInterval(()=>{
    const now=Math.floor(Date.now()/60000)
    if(now===minute)return
    minute=now
    if(pets.size)syncPeriod()
  },1000)
  clock.unref()
  return {
    async handler(req:IncomingMessage,res:ServerResponse) {
      const reply=(status:number,value:unknown)=>{res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(value))}
      if(req.method!=='POST') return reply(405,{ok:false,error:'请使用 POST 请求。'})
      if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??'')) return reply(415,{ok:false,error:'请选择 JSON 格式。'})
      try {
        let data=''
        for await(const part of req){data+=part;if(data.length>4096) throw Error('桌宠操作参数过长。')}
        const body=JSON.parse(data)
        if(!body || typeof body!=='object' || !['status','open','recall'].includes(body.action)) throw Error('未知的桌宠操作。')
        const task=queue.then(()=>request(body))
        queue=task.catch(()=>{})
        reply(200,{ok:true,value:await task})
      }catch(e){reply(400,{ok:false,error:e instanceof Error?e.message:'无法操作桌宠。'})}
    },
    async dispose() {
      disposed=true
      clearInterval(clock)
      await queue
      await Promise.all([...pets.values()].map(closePet))
    }
  }
}
