"""Fold the accepted navy train into the opening of the classic green chair."""
from pathlib import Path
import io,json,hashlib,os
import cv2
import numpy as np
from PIL import Image
plugin=Path(__file__).resolve().parents[1]
public=plugin/'public'
office=plugin.parents[1]/'overlays/deepseek-harness/luma-full/files/packages/client/ui-brand-official/src/client/office2d/roomSeated.generated.json'
record=json.loads(office.read_bytes())['lu-mi-v1']['quarterRight']
path=public/record['src'][1:];data=path.read_bytes();assert hashlib.sha256(data).hexdigest()==record['sha256']
source=Image.open(io.BytesIO(data)).convert('RGBA');w,h=record['cell'];count=record['count']
yy,xx=np.indices((h,w),dtype=np.float32)
def smooth(low,high,v):
 t=np.clip((v-low)/(high-low),0,1);return t*t*(3-2*t)
# Coordinates on the original 352px seated cel. Trace the illustrated skirt
# edge around the leading thigh, then keep *both* arms, shins and button boots.
leg_outline=[(226,218),(234,223),(233,233),(230,240),(224,246),(217,251),
             (217,257),(209,262),(204,265),(201,273),(201,279),
             (197,286),(197,h),(w,h),(w,218)]
leg=np.zeros((h,w),np.uint8)
cv2.fillPoly(leg,[np.asarray(leg_outline,np.int32)],255,cv2.LINE_AA)
load=smooth(218,265,yy)
# In this specific projection, the green back is on the left. The near knee
# is at x=229. Only fabric leaving the cushion to its right can hang down.
length=smooth(217,244,yy)
src_y=(yy+np.maximum(yy-218,0)*(.95*length)).astype('float32')
target_mid=190+26*load;source_mid=190-24*load;width_factor=1-.65*load
src_x=(source_mid+(xx-target_mid)/width_factor).astype('float32')
folded=Image.new('RGBA',source.size)
checks=[]
for i in range(count):
 image=np.asarray(source.crop((i*w,0,(i+1)*w,h))).copy()
 r,g,b=image[:,:,:3].astype('int16').transpose(2,0,1)
 # Rear hair tips keep their individual strands and original position. The
 # gold-edged ruffles at the same height belong to the cloth layer.
 hair=(xx<194)&(yy<268)&(r>=g-1)&(b-r<21)&(b-g<33)&(r<118)
 fixed=np.maximum(leg.astype(np.float32)/255,hair.astype(np.float32))
 fixed=np.maximum(fixed,(yy<=216).astype(np.float32))
 cloth=image.astype(np.float32)/255.
 cloth[:,:,3]*=(1-fixed);cloth[:,:,:3]*=cloth[:,:,3:4]
 cloth=cv2.remap(cloth,src_x,src_y,cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)
 stable=image.astype(np.float32)/255.;stable[:,:,3]*=fixed;stable[:,:,:3]*=stable[:,:,3:4]
 result=stable+cloth*(1-stable[:,:,3:4]);result[:,:,:3]/=np.maximum(1e-7,result[:,:,3:4]);rgba=np.uint8(np.clip(result*255+.5,0,255))
 keep=(yy<=216)|((leg==255)&(image[:,:,3]>0));rgba[keep]=image[keep]
 # The back and caster axis are completely closed to loose cloth, including
 # translucent highlights. Material remains visible only in the front gap.
 no_cloth=(yy>273)&(xx<197)
 rgba[no_cloth]=0
 assert not rgba[no_cloth,3].any(),f'rear hem leaked in exposure {i}'
 assert np.array_equal(rgba[keep],image[keep])
 checks.append(dict(frame=i,protectedOpaquePixels=int((keep&(image[:,:,3]>0)).sum()),
                    changedPixels=int(((rgba!=image).any(2)&((rgba[:,:,3]>0)|(image[:,:,3]>0))).sum()),
                    originalBlockedPixels=int((image[no_cloth,3]>24).sum()),fixedBlockedPixels=0))
 folded.paste(Image.fromarray(rgba),(i*w,0))
out=io.BytesIO();folded.save(out,'WEBP',lossless=True,method=4);blob=out.getvalue();digest=hashlib.sha256(blob).hexdigest()
rel='luma-office/luma-plugin-art/room-seated/classic-green-chair-lu-mi-v1.'+digest[:12]+'.webp'
catalog=json.loads((plugin/'lib/asset-manifest.json').read_bytes())
entry=next((v for v in catalog if v['path']==rel),None)
if not entry or entry['sha256']!=digest:
 raise ValueError('Fold differs from the registered classic green-chair painting')
for root in (plugin/'art/release-assets',public):
 target=root/rel
 if not target.is_file() or target.read_bytes()!=blob:
  target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(blob)
print(rel,len(blob),checks[0])
