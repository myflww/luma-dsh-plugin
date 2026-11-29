"""Assemble both painted Lu Mi outfits for Windows and register their bed contacts."""
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

import cv2
import numpy as np
from PIL import Image

from standing_motion import smooth

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / "native-desktop/pet-art"
SPECIALS = ROOT / "art/desktop-performances/lu-mi-specials"
W, H, CX, SOLE = 384, 336, 192, 300
GY, GX = np.indices((H, W), dtype=np.float32)
# Paintings normalized to a 320-pixel long side. Register their faces to the
# standing crop, with the support point at the shoe, seat, or taskbar ledge.
# Rows follow the native atlas order: greet, drowsy, lunch, ledge. The last
# value adjusts the width below the collar without resizing the face or horns.
SPECIAL_MARKS = {
    "lu-mi-base": (
        (1.00, (92, 319), 98, .71, 1.),
        (.96, (75, 319), 98, .75, 1.),
        (.89, (145, 318), 127, .52, .92),
        (.60, (136, 278), 184, .52, 1.),
    ),
    "lu-mi-v1": (
        (1.04, (109, 319), 100, .68, 1.),
        (1.00, (79, 319), 100, .71, 1.),
        (.98, (111, 318), 121, .46, .96),
        (.60, (138, 273), 183, .48, 1.),
    ),
}
placement_spec = importlib.util.spec_from_file_location(
    "idle_gesture_placement", ROOT / "scripts/prepare-idle-gestures.py"
)
placement = importlib.util.module_from_spec(placement_spec)
placement_spec.loader.exec_module(placement)


def crop(image):
    return image.crop(image.getchannel("A").getbbox())


def painted_specials(key):
    with Image.open(SPECIALS / (key + ".png")) as sheet:
        pixels = np.array(sheet.convert("RGBA"))
    alpha = pixels[:, :, 3]
    count, labels, stats, centres = cv2.connectedComponentsWithStats(np.uint8(alpha >= 28))
    subjects = [i for i in range(1, count) if stats[i, cv2.CC_STAT_AREA] > 60000]
    if len(subjects) != 4:
        raise ValueError(f"Expected four painted desktop poses for {key}")
    subjects.sort(key=lambda i: (centres[i, 1] >= alpha.shape[0] / 2, centres[i, 0]))
    # The tallest horns cross equal quadrants. Assign the antialiased edge to
    # its nearest drawing instead of cutting the sheet on a fixed grid.
    distance = np.stack([
        cv2.distanceTransform(np.uint8(labels != subject), cv2.DIST_L2, 3)
        for subject in subjects
    ])
    owners = distance.argmin(axis=0)
    frames = []
    for panel, (scale, contact, collar, body, width) in zip((0, 1, 3, 2), SPECIAL_MARKS[key], strict=True):
        paint = pixels.copy()
        paint[:, :, 3] = np.where((owners == panel) & (distance[panel] < 14), alpha, 0)
        image = Image.fromarray(paint)
        bounds = image.getchannel("A").point(lambda a: 255 if a >= 16 else 0).getbbox()
        image = image.crop(bounds)
        image.thumbnail((320, 320), Image.Resampling.LANCZOS)
        registered = placement.place(np.asarray(image), scale, contact, (CX, SOLE), collar, body)
        if width != 1:
            shoulder = SOLE - scale * (contact[1] - collar) * body
            row_width = 1 + (width - 1) * smooth(shoulder, shoulder + 22, GY)
            registered = cv2.remap(registered, CX + (GX - CX) / row_width, GY, cv2.INTER_LINEAR)
        frames.append(placement.straight(registered))
    return frames



def panel(sheet, cols, rows, col, row):
    w,h=sheet.size
    image=sheet.crop((col*w//cols,row*h//rows,(col+1)*w//cols,(row+1)*h//rows))
    # Trim soft specks outside the contiguous silhouette before registration.
    rgba=np.array(image)
    _,labels,stats,_=cv2.connectedComponentsWithStats(np.uint8(rgba[:,:,3]>76))
    subject=1+np.argmax(stats[1:,cv2.CC_STAT_AREA])
    rim=cv2.dilate(np.uint8(labels==subject),np.ones((9,9),np.uint8))
    rgba[:,:,3]*=rim
    return crop(Image.fromarray(rgba))


def painted_gestures(key):
    with Image.open(SPECIALS/(key+"-gestures.png")) as source:
        keys=[panel(source.convert("RGBA"),4,2,i%4,i//4) for i in range(8)]
    # All eight poses were drawn at one scale. A polite bow lowers the head.
    scale=256/np.median([im.height for i,im in enumerate(keys) if i!=3])
    frames=[]
    for im in keys:
        size=tuple(round(n*scale) for n in im.size)
        cell=Image.new("RGBA",(W,H))
        cell.paste(im.resize(size,Image.Resampling.LANCZOS),(CX-size[0]//2,SOLE-size[1]))
        frames.append(cell)
    return frames


def resting_at_edge(ledge):
    # A feathered antialias fringe below the elbows would float above the last
    # screen pixel after Windows reduces this painting at the current DPI.
    image=crop(ledge)
    alpha=np.asarray(image.getchannel("A"))
    contact=np.flatnonzero((alpha>=180).sum(axis=1)>=max(3,image.width*.05))
    return image.crop((0,0,image.width,int(contact[-1])+1))


def costume(key, rest, col):
    greet,drowsy,lunch,ledge=painted_specials(key)
    keys=painted_gestures(key)
    frames=[greet,drowsy,lunch,ledge]
    for i in (0,2,4):
        start,end=[placement.premultiply(im) for im in keys[i:i+2]]
        frames.extend([keys[i],placement.straight(placement.ease_towards(start,end,.54,[CX,SOLE])),
                       keys[i+1],placement.straight(placement.ease_towards(end,start,.48,[CX,SOLE]))])
    atlas=Image.new("RGBA",(W*4,H*4))
    for i,frame in enumerate(frames):
        area=frame.getchannel("A").getbbox()
        if not area or min(*area[:2],W-area[2],H-area[3])<2: raise ValueError((key,i,area))
        atlas.paste(frame,((i%4)*W,(i//4)*H))
    sleep=panel(rest,2,2,col,0)
    peek=panel(rest,2,2,col,1)
    # The painted ledge performance has sleeping eyes and elbows resting on its baseline.
    night=resting_at_edge(ledge)
    side=peek.rotate(-50,Image.Resampling.BICUBIC,expand=True)
    for group,im in {"":crop(side),"bottom":peek,"bottom-night":night,"greet":crop(greet),
            "drowsy":crop(drowsy),"lunch":crop(lunch),"ledge":sleep,"performance":atlas}.items():
        out=DEST/group/(key+".png")
        im.save(out,compress_level=8)
    return {"sourceSha256":hashlib.sha256((SPECIALS/"rest.png").read_bytes()).hexdigest(),
            "size":list(sleep.size),"backOfHead":[.19,.30],"hips":[.66,.61],"feetCenter":[.90,.76]}


def build():
    with Image.open(SPECIALS/"rest.png") as sheet:
        rest=sheet.convert("RGBA")
    contacts={key:costume(key,rest,i) for i,key in enumerate(("lu-mi-base","lu-mi-v1"))}
    (ROOT/"art/original-sleep-landmarks.json").write_text(json.dumps(contacts,indent=2)+"\n",encoding="utf8")
    subprocess.run([sys.executable,str(Path(__file__).with_name("prepare-bedroom-sleep.py"))],check=True)


if __name__=="__main__":
    build()
