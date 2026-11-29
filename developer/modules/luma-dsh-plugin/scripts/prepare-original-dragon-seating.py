"""Prepare the original silver dragon's seated costume on existing office/bedroom anchors.

Only this costume is published. Existing room furniture and the other costumes'
station drawings are not part of this builder.
"""
import argparse
import hashlib
import io
import json
import math
import os
from pathlib import Path
import tempfile
import cv2
import numpy as np
from PIL import Image
from historical_longmama import panels

ROOT=Path(__file__).resolve().parents[1]
KEY='longmama-base'
ART=Path('luma-office/luma-plugin-art')
SHEET='art/desk-q-keys/historical-longmama/seated.png'
MARKS=[
    {'hip':[50,68],'head':[50,25],'palms':[[43,46],[57,46]],'knee':[59,75],'sole':[55,96]},
    {'hip':[50,68],'head':[49,25],'palms':[[74,44],[84,46]],'knee':[70,61],'sole':[76,92]},
    {'hip':[48,68],'head':[49,25],'palms':[[74,44],[84,46]],'knee':[71,62],'sole':[78,93]},
    {'hip':[46,68],'head':[49,25],'palms':[[71,43],[79,46]],'knee':[69,62],'sole':[74,93]},
]


def read(path):
    return json.loads(path.read_text(encoding='utf8'))


def write(path,data):
    path.parent.mkdir(exist_ok=True,parents=True)
    with tempfile.NamedTemporaryFile(dir=path.parent,delete=False) as f:
        f.write(data);f.flush();os.fsync(f.fileno());name=f.name
    os.replace(name,path)


def unpack(image):
    x,y,r,b=image.getchannel('A').point(lambda a:255 if a>80 else 0).getbbox()
    return (x+r)/2,y,(b-y)/100


def remap(image,x,y):
    rgba=np.asarray(image,dtype=np.float32)/255
    rgba[:,:,:3]*=rgba[:,:,3:4]
    result=cv2.remap(rgba,np.float32(x),np.float32(y),cv2.INTER_LINEAR)
    result[:,:,:3]/=np.maximum(result[:,:,3:4],1e-8)
    return Image.fromarray(np.uint8(np.clip(result*255+.5,0,255)))


def fit(image,column,meta,size,body_scale,phase,measured=None,geometry=None,strict=False):
    h,w=size[1],size[0]
    cx,top,unit=unpack(image)
    geom=geometry or MARKS[column]
    xx,yy=np.meshgrid(np.arange(w,dtype=float),np.arange(h,dtype=float))
    src_marks=np.float64([geom['head'],geom['hip'],*geom['palms'],geom['knee'],geom['sole']])
    hp,sp=np.float64(meta['hip']),np.float64(meta['head'])
    # Register the rigid skull, the supporting hip and both physical wrist
    # contacts separately. The forward-reaching forearm may foreshorten.
    cuff=np.float64(meta['palms'])
    target=np.float64([sp,hp,*cuff,meta['knee'], meta['sole']])
    target_ys=[sp[1]-geom['head'][1]*body_scale,sp[1],hp[1],meta['sole'][1]+(100-geom['sole'][1])*body_scale]
    source_ys=[0,geom['head'][1],geom['hip'][1],100]
    base_x=hp[0]+(src_marks[:,0]-geom['hip'][0])*body_scale
    base_y=np.interp(src_marks[:,1],source_ys,target_ys)
    current=np.column_stack((base_x,base_y))
    correction=current-target
    # A train, tail or planted shoe must not be stretched across the old
    # mascot's shorter body just to hit an unrelated landmark. Bound local
    # deformation and register the actual new contact instead.
    length=np.linalg.norm(correction,axis=1)
    limit=body_scale*4.2
    if not strict:
        correction*=np.minimum(1,limit/np.maximum(1.e-6,length))[:,None]
    if column==0:
        correction[4:]=0
    target=current-correction
    if measured is not None:
        measured.update(head=target[0].round(2).tolist(),hip=target[1].round(2).tolist(),
                        palms=target[2:4].round(2).tolist(),knee=target[4].round(2).tolist(),
                        sole=target[5].round(2).tolist(),soleY=round(float(target[5,1]),2))
    pins=[*target];delta=list(correction)
    # Hold the top, temples and wing roots. The facial profile is already
    # painted toward the screen and must not turn when the hands move.
    for ox,oy in [(-.35,-.5),(.35,-.5),(-.4,.05),(.4,.05),(0,-.60)]:
        pins.append(sp+[ox*100*body_scale,oy*100*body_scale]);delta.append([0,0])
    target=np.asarray(pins);delta=np.asarray(delta);sigma=body_scale*12.5
    kernel=lambda dx,dy:np.exp(-.5*(dx*dx+dy*dy)/sigma**2)
    K=kernel(target[:,None,0]-target[None,:,0],target[:,None,1]-target[None,:,1])
    weights=np.linalg.solve(K+np.eye(len(target))*.025,delta)
    tx=xx.copy();ty=yy.copy()
    for idx,pt in enumerate(target):
        k=kernel(xx-pt[0],yy-pt[1]);tx+=weights[idx,0]*k;ty+=weights[idx,1]*k
    if column:
        for j,pt in enumerate(cuff):
            q=kernel((xx-pt[0])*2.2,(yy-pt[1])*2.3)
            ty+=q*body_scale*.52*math.sin(phase+j*math.pi*.72)
    sx=cx+(geom['hip'][0]+(tx-hp[0])/body_scale-50)*unit
    uy=np.interp(ty,target_ys,source_ys,left=-30,right=130)
    return remap(image,sx,top+uy*unit)


def build(package,indexdir,stage):
    # Baseline contact measurements are immutable authoring inputs. Never
    # feed a previously registered output back into its own deformation.
    basis=read(ROOT/'art/desk-q-keys/historical-longmama/contact-basis.json')
    rear,front,room=basis['rear'],basis['front'],basis['room']
    drawings=panels(ROOT/SHEET,4)
    # The lower edge of the workstation's cushion supports a folded lap.
    # These two dedicated seated views leave air below the rear of the hips;
    # both shins hang in front of the seat and both heels point under the desk.
    tucked=panels(ROOT/'art/desk-q-keys/historical-longmama/seat-edge.png',2)
    tuck_geometry=[
        dict(hip=[55,79],head=[53,26],palms=[[74,45],[84,47]],knee=[77,66],sole=[85,97]),
        dict(hip=[51,78],head=[49,26],palms=[[71,44],[81,47]],knee=[73,65],sole=[80,97]),
    ]
    records={}
    def publish(family,name,frames,columns):
        w,h=frames[0].size;atlas=Image.new('RGBA',(w*columns,h*math.ceil(len(frames)/columns)))
        for i,frame in enumerate(frames):atlas.paste(frame,(w*(i%columns),h*(i//columns)))
        file=io.BytesIO();atlas.save(file,format='WEBP',lossless=True,method=4,exact=True)
        blob=file.getvalue();sha=hashlib.sha256(blob).hexdigest();rel=(ART/family/(name+'.'+sha[:12]+'.webp')).as_posix()
        write(stage/rel,blob);records[rel]=dict(path=rel,bytes=len(blob),sha256=sha)
        return dict(src='/'+rel,sha256=sha)
    def cycle(column,model,size,s,count,bedroom=False,shallow=False):
        measured={}
        poses=drawings
        geom=None
        index=column
        stride=4
        if bedroom:
            index=0 if column==2 else 1
            poses=tucked
            stride=2
            geom=tuck_geometry[index]
        if shallow:
            # At a nearly straight rear desk the nape, wings and folded lap
            # hide the wrists. Use the real back of the body, not a long side
            # arm mathematically dragged through the chest.
            index=0
        result=[fit(poses[index+(stride if i>=count//2 else 0)],index,model,size,s,i*math.tau/count,
                    measured if i==0 else None,geom,bedroom) for i in range(count)]
        if bedroom:
            # The desk vanishes up/right in actor-local coordinates. Project
            # the whole forward thigh, shin, narrow hanging cloth and toes on
            # that receding plane. The cushion contact and rear silhouette stay
            # fixed and the renderer mirrors this entire rig for left desks.
            yy,xx=np.indices((size[1],size[0]),dtype=np.float32)
            knee=np.asarray(measured['knee']);hip=np.asarray(measured['hip']);sole=np.asarray(measured['sole'])
            def slant(x,y):
                width=np.clip((x-hip[0]-20)/45,0,1)
                lower=np.clip((y-knee[1]+24)/max(26,sole[1]-knee[1]+15),0,1)
                return .29*(x-knee[0])*width*lower
            result=[remap(frame,xx,yy+slant(xx,yy)) for frame in result]
            measured['sole'][1]=round(float(sole[1]-slant(*sole)),2)
            measured['soleY']=measured['sole'][1]
        if shallow:
            model['wristsOccluded']=True
            model['forearm']='M0 0Z'
            model['cuffRadius']=0
        else:
            model.update(measured)
        if index and not shallow:
            elbow=np.asarray(model['nearElbow'])
            wrist=np.asarray(model['palms'][1]);v=wrist-elbow
            side=np.array([-v[1],v[0]])/max(1,np.linalg.norm(v))
            width=float(model['cuffRadius'])
            outline=[elbow+side*width,wrist+side*width*.75,wrist-side*width*.75,elbow-side*width]
            model['forearm']='M'+' L'.join(f'{x:.2f} {y:.2f}' for x,y in outline)+'Z'
        return result
    # A fitted chair already exists in each room. Use isolated actor art for
    # the lower body as well as the top bank, including when the shins animate.
    rear.pop('joints',None)
    banks=[]
    for col,kind in [(0,'rear'),(2,'oblique'),(1,'shallow')]:banks+=cycle(col,rear[kind],rear['cell'],3.,8,shallow=(kind=='shallow'))
    rear.update(publish('rear-desk',KEY,banks,8))
    rear['highOblique'].update(publish('rear-desk',KEY+'-high',cycle(3,rear['highOblique'],rear['cell'],3.,8),8))
    for kind,col in [('side',3),('quarter',2)]:
        model=room[kind]
        model['knee']=[model['knee'][0]+5,model['knee'][1]-1.5]
        model.update(publish('bedroom-seated',KEY+'-'+kind,cycle(col,model,model['cell'],3.7,4,bedroom=True),4))
    # The canonical original installation includes four real frontal typing cels.
    raw=next((ROOT/'public/luma-office/assets').glob('longmama-typing-front-v1.*.png'))
    frames=[];ww,hh=front['cell'];src=Image.open(raw).convert('RGBA');origW=src.width//4
    yy,xx=np.indices((hh,ww),dtype=float)
    for i in range(4):
        part=src.crop((i*origW,0,(i+1)*origW,src.height));cx,t,unit=unpack(part)
        # The historical rear split and silver rose belt are left intact.
        # Her two palm centres straddle this authored counter registration.
        u=cx+((xx-front['palms'][0])/3.38-2.3)*unit
        v=t+((yy-front['palms'][1])/3.38+56.2)*unit
        frames.append(remap(part,u,v))
    front.update(publish('office-reception',KEY,frames,4))
    payload={'key':KEY,'deskRearPoses':rear,'officeReceptionPoses':front,'bedroomSeated':room,'assets':records}
    write(stage/'seating-fragment.json',(json.dumps(payload,ensure_ascii=False,indent=2)+'\n').encode())


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--package',type=Path,default=ROOT)
    parser.add_argument('--index-dir',type=Path,required=True)
    parser.add_argument('--stage',type=Path,required=True)
    args=parser.parse_args();build(args.package,args.index_dir,args.stage)
