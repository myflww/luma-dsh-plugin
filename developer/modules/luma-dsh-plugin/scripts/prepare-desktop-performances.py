"""Build Windows performance cels from the original costume drawings and painted snack/bow keys."""
from pathlib import Path
import importlib.util
import json
import numpy as np
import cv2
from PIL import Image

ROOT=Path(__file__).resolve().parents[1]
OFFICE=ROOT.parents[1]/'overlays/deepseek-harness/luma-full/files/packages/client/ui-brand-official/src/client/office2d'
ART=ROOT/'art/desktop-performances'
PET=ROOT/'native-desktop/pet-art'
spec=importlib.util.spec_from_file_location('gesture_drawing',ROOT/'scripts/prepare-idle-gestures.py')
gesture=importlib.util.module_from_spec(spec)
spec.loader.exec_module(gesture)

def cut_keys(key,pat=False):
    role,variant=key.rsplit('-',1)
    paired=role in ['gemini','grok']
    board=(ART/'pat' if pat else ART)/(('gemini-grok' if paired else role)+'.png')
    columns=2 if pat else 4
    line=int(role=='grok' if paired else variant=='v1')
    im=np.asarray(Image.open(board).convert('RGBA'))
    h,w=im.shape[:2]
    # Rows share a clear gutter even when an eartip extends past the nominal half.
    col_alpha=im[:,:,3]
    centre=h//2
    ysplit=min(range(centre-h//10,centre+h//10),key=lambda y:int((col_alpha[y]>200).sum())+abs(y-centre)*.04)
    strip=im[0:ysplit] if line==0 else im[ysplit:h]
    cuts=[0]
    for j in range(1,columns):
        at=w*j//columns
        cuts.append(min(range(at-w//16,at+w//16),key=lambda x:int((strip[:,x,3]>210).sum())+abs(x-at)*.04))
    cuts.append(w)
    for x1,x2 in zip(cuts,cuts[1:]):
        cel=strip[:,x1:x2].copy()
        alpha=cel[:,:,3]
        core=np.uint8(alpha>=218)
        n,labels,stats,_=cv2.connectedComponentsWithStats(core)
        if n<=1:raise ValueError(str(board))
        body=1+int(np.argmax(stats[1:,4]))
        distance=cv2.distanceTransform(np.uint8(labels!=body),cv2.DIST_L2,5)
        keep=[body]+[i for i in range(1,n) if stats[i,4]>=5 and distance[labels==i].min()<.10*strip.shape[0]]
        ink=np.isin(labels,keep)
        dist=cv2.distanceTransform(np.uint8(~ink),cv2.DIST_L2,5)
        cel[:,:,3]=np.uint8(255*np.clip((alpha.astype(float)-134)/110,0,1)*np.clip((3.25-dist)/2.25,0,1)+.5)
        yield np.asarray(Image.fromarray(cel).crop(Image.fromarray(cel[:,:,3]).getbbox()))

def drawings(key):
    return [np.asarray(Image.open(PET/n/(key+'.png')).convert('RGBA')) for n in ('greet','drowsy','lunch','ledge')]+list(cut_keys(key))+list(cut_keys(key,True))

def place(image,mark):
    # Anchor the painted face and supporting foot independently of horns and head tilt.
    return gesture.place(image,mark['scale'],mark['contact'],[192,300],mark['collar'],mark['body'])

def build_gemini():
    """Register the current twelve drawings of the prism dress to the Windows pet."""
    key = 'gemini-v1'
    with Image.open(ART / (key + '.webp')) as sheet:
        width, height = sheet.width // 4, sheet.height // 3
        drawings = []
        for i in range(12):
            x, y = i % 4 * width, i // 4 * height
            tile = sheet.crop((x, y, x + width, y + height)).convert('RGBA')
            drawings.append(tile.crop(tile.getchannel('A').getbbox()))

    # Keep the same head scale through standing, sitting and leaning. The
    # curtsy bends both knees, so its halo must drop along with the shoulders.
    heights = [256, 253, 203, 145, 256, 256, 256, 242, 256, 253]
    # Source eye spacing varies with the framing of each painting. Register
    # the whole head as one shape; absorb the height difference below the neck.
    face_scales = [.81, .81, .88, 1., .82, .82, .82, .86, .83, .86]
    collars = [.59, .59, .65, .81, .60, .60, .58, .66, .57, .59]
    keys = []
    for i, (drawing, height) in enumerate(zip(drawings[:10], heights, strict=True)):
        scale = height / drawing.height * face_scales[i]
        width = round(drawing.width * scale)
        collar = round(drawing.height * collars[i])
        head_height = round(collar * scale)
        body = Image.new('RGBA', (width, height))
        for top, bottom, dest_top, dest_bottom in [
            (0, collar, 0, head_height), (collar, drawing.height, head_height, height)
        ]:
            part = drawing.crop((0, top, drawing.width, bottom))
            body.paste(part.resize((width, dest_bottom - dest_top), Image.Resampling.LANCZOS), (0, dest_top))
        # Register standing keys at the supporting shoe. Seated and leaning
        # keys rest on a wider base with the torso centered above the support.
        contact = width // 2
        if i not in (2, 3):
            ink = np.asarray(body.getchannel('A'))
            _, xs = np.where(ink[-4:] > 110)
            contact = round(float(np.median(xs)))
        frame = Image.new('RGBA', (384, 336))
        frame.paste(body, (192 - contact, 300 - height))
        keys.append(frame)

    frames = keys[:4]
    for first, outward, inward in [(4, .54, .38), (6, .50, .54), (8, .48, .45)]:
        base, peak = keys[first:first + 2]
        a, b = gesture.premultiply(base), gesture.premultiply(peak)
        frames.extend((base, gesture.straight(gesture.ease_towards(a,b,outward,[192,300])),
                       peak, gesture.straight(gesture.ease_towards(b,a,inward,[192,300]))))

    atlas = Image.new('RGBA', (384 * 4, 336 * 4))
    for i, frame in enumerate(frames):
        atlas.paste(frame, (i % 4 * 384, i // 4 * 336))
    atlas.save(PET / 'performance' / (key + '.png'), compress_level=8)
    for folder, i in [('greet', 0), ('drowsy', 1), ('lunch', 2), ('ledge', 3), ('', 10), ('bottom', 11)]:
        portrait = drawings[i].copy()
        limit = 360 if i >= 10 else 320
        portrait.thumbnail((limit, limit), Image.Resampling.LANCZOS)
        portrait.save(PET / folder / (key + '.png'), compress_level=8)

def build():
    registrations=json.loads((ART/'registration.json').read_text('utf8'))
    output=PET/'performance'
    output.mkdir(exist_ok=True)
    for key,marks in registrations.items():
        if key in ("lu-mi-base","lu-mi-v1"):continue
        if key=='gemini-v1':
            build_gemini()
            continue
        if key=='longmama-base':
            from historical_longmama import build as build_original_dragon
            build_original_dragon()
            continue
        cells=[place(im,mark) for im,mark in zip(drawings(key),marks,strict=True)]
        present,bite,ready,bow,pat_ready,pat_response=cells[4:]
        guide=[192,300]
        frames=cells[:4]+[present,gesture.ease_towards(present,bite,.54,guide),bite,
                         gesture.ease_towards(bite,present,.38,guide), ready,
                         gesture.ease_towards(ready,bow,.50,guide),bow,gesture.ease_towards(bow,ready,.54,guide),
                         pat_ready,gesture.ease_towards(pat_ready,pat_response,.48,guide),pat_response,
                         gesture.ease_towards(pat_response,pat_ready,.45,guide)]
        sheet=Image.new('RGBA',(384*4,336*4))
        for i,im in enumerate(frames):
            frame=gesture.straight(im)
            area=frame.getchannel('A').getbbox()
            if not area or min(area[0],area[1],384-area[2],336-area[3])<2:raise ValueError((key,i,'clipped',area))
            sheet.paste(frame,(384*(i%4),336*(i//4)))
        sheet.save(output/(key+'.png'),compress_level=8)

if __name__=='__main__':
    build()
    from original_lumi_performances import build as build_lumi
    build_lumi()
