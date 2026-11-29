"""Compile three independently rigged pickup drawings per costume.

Landmarks use a 100-unit silhouette height, x=50 on the centre of the alpha
bounds, and y=0 at the crown. Rotation pivots are written in final cel pixels.
Run after prepare-actor-poses.py so lift and landing match the current stand.
"""
import argparse
import io
import json
import math
from hashlib import sha256
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
OFFICE = ROOT.parents[1] / 'overlays/deepseek-harness/luma-full/files/packages/client/ui-brand-official/src/client/office2d'
KEYS = ROOT / 'art/actor-poses-keys/pickup-variants'
ART = Path('luma-office/luma-plugin-art')
RELEASE = ROOT / 'art/release-assets'
W, H = 384, 336


def read_json(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def write_json(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf8')


def bounds(image):
    return image.getchannel('A').point(lambda a: 255 if a > 80 else 0).getbbox()


def measured_box(image):
    left, top, right, bottom = bounds(image)
    return (left + right) / 2, top, (bottom - top) / 100


def register(image, mark, target):
    center, top, unit = measured_box(image)
    eyes = np.array(mark['eyes'])
    goal = np.asarray(target)[:, :2]
    # Agreement in both eye line and overall scale. Some suspended paintings
    # have a deliberately extended leg which must still clear the cell edge.
    scale = np.clip(math.dist(*goal) / math.dist(*eyes), 2.36, 2.70)
    x, y = eyes.mean(axis=0)
    tx, ty = goal.mean(axis=0)
    ox = tx - (center / unit + x - 50) * scale
    oy = ty - (top / unit + y) * scale
    # RGBA resampling must be premultiplied at partly transparent hair tips.
    matrix = (unit / scale, 0, -ox * unit / scale, 0, unit / scale, -oy * unit / scale)
    return image.transform((W, H), Image.Transform.AFFINE, matrix, Image.Resampling.BICUBIC)


def separate(image, mark):
    rgba = np.array(image)
    alpha = rgba[:, :, 3]
    center, top, unit = measured_box(image)
    def point(x, y):
        return (center + (x - 50) * unit, top + y * unit)

    def poly(points):
        mask = np.zeros((H, W), np.uint8)
        cv2.fillPoly(mask, [np.rint([point(x, y) for x, y in points]).astype(np.int32)], 255)
        return mask != 0

    yy, xx = np.indices((H, W))
    x = (xx - center) / unit + 50
    y = (yy - top) / unit
    waist, waist_y, hem, half = mark['skirt']
    face_x, face_y = np.mean(mark['eyes'], axis=0)
    palms = np.zeros_like(alpha, dtype=bool)
    for ax, ay, bx, by in mark.get('hands', []):
        hand = np.zeros_like(alpha)
        cv2.line(hand, tuple(np.rint(point(ax, ay)).astype(int)), tuple(np.rint(point(bx, by)).astype(int)),
                 255, round(7 * unit), lineType=cv2.LINE_AA)
        palms |= hand > 0

    masks, pivots = [], []
    for side in (-1, 1):
        # Follow the outermost lock from behind the ear through the ends.
        # Moving the outer locks leaves the fringe and face rigid at the grip.
        start = face_y + 7
        end = mark['hairEnd']
        threshold = np.interp(y, [start, start+10, end-4, end],
                              [17, 18, half-1, half+1])
        mask = ((x-face_x)*side > threshold) & (y >= start) & (y <= end) & ~palms
        if 'hairRegions' in mark:
            mask=poly(mark['hairRegions'][0 if side<0 else 1]) & ~palms
        masks.append(mask)
        pivots.append(point(face_x + side*19, start+2))

    for kx, ky, fx, fy in mark['legs']:
        dx, dy = fx-kx, fy-ky
        length = math.hypot(dx, dy)
        vx, vy = -dy/length, dx/length
        # A broad shoe pocket follows the toe; the narrow top stays at the knee.
        path = [(kx-.10*dx, ky-.10*dy, 4.3), (kx+.72*dx, ky+.72*dy, 3.8),
                (fx+.12*dx, fy+.12*dy, 5.3), (fx+.29*dx, fy+.29*dy, 4.8)]
        points = [(ax+vx*r, ay+vy*r) for ax,ay,r in path]
        points += [(ax-vx*r, ay-vy*r) for ax,ay,r in reversed(path)]
        masks.append(poly(points))
        pivots.append(point(kx, ky))
    if 'legOutlines' in mark:
        masks[2:4]=[poly(outline) for outline in mark['legOutlines']]
    garment = poly([(waist-8,waist_y), (waist+8,waist_y),
                    (waist+half,hem-4), (waist+half-1,hem+1), (waist,hem+3),
                    (waist-half+1,hem+1), (waist-half,hem-4)]) & ~palms
    if 'garmentOutline' in mark:
        garment=poly(mark['garmentOutline']) & ~palms
    masks.append(garment)
    pivots += [point(waist, waist_y+2), point(face_x, face_y)]

    # Shoes and the visible knee in front of the hem retain their outlines.
    owner = np.full_like(alpha, 5)
    for i in (2,3,4,0,1):
        owner[masks[i] & (owner == 5)] = i
    # At separated shoes include the complete silhouette, including small
    # tassels outside the stroke. The two feet meet at a nearest-shin seam.
    shin_distance = []
    for kx,ky,fx,fy in mark['legs']:
        t = np.clip((y-ky)/max(1,fy-ky),0,1)
        shin_distance.append(abs(x - (kx+t*(fx-kx))))
    d1,d2 = shin_distance
    feet = (y > max(hem+7,82)) & (np.minimum(d1,d2)<8)
    owner[feet] = np.where(d1[feet] < d2[feet], 2, 3)

    # Snap the guides to the painted seams. In particular, the front edge of
    # a skirt often crosses a knee diagonally, and a hand interrupts the hair.
    seeds = np.zeros_like(alpha,dtype=np.int32)
    for i in range(6):
        region = np.uint8((owner==i) & (alpha>45))
        interior = cv2.erode(region, np.ones((9,9),np.uint8))
        seeds[interior!=0] = i+1
    seeds[cv2.dilate(alpha,np.ones((5,5),np.uint8))<8] = 7
    layout = cv2.watershed(np.ascontiguousarray(rgba[:,:,:3]),seeds)
    valid = (layout>0) & (layout<=6)
    owner[valid] = layout[valid]-1

    # Isolated bits of hem, loose curls and tips of shoes cannot remain pinned
    # to the face. Assign these displaced outlines to their adjoining painter.
    _, labels, stats, _ = cv2.connectedComponentsWithStats(np.uint8((owner==5) & (alpha>4)))
    largest = 1+np.argmax(stats[1:,cv2.CC_STAT_AREA])
    distances = np.stack([cv2.distanceTransform(np.uint8((owner!=i)|(alpha<8)),cv2.DIST_L2,5) for i in range(5)])
    for label in range(1,len(stats)):
        if label==largest:
            continue
        component = labels==label
        if y[component].mean() > waist_y:
            owner[component] = np.argmin(distances[:,component].mean(axis=1))

    # Pad under the next foreground material. A rotated hem must continue over
    # the leg root, and the hair continues behind a stationary forearm. Only
    # extend within the opaque interior, so no second shoe contour survives.
    if 'tailOutline' in mark:
        for i in (2,3):
            # Calf and shoe silhouettes can overlap another white/lilac material.
            # Limit colour-based watershed growth at those measured boundaries.
            spill=(owner==i)&(cv2.dilate(np.uint8(masks[i]),np.ones((3,3),np.uint8))==0)
            owner[spill]=np.where(garment[spill],4,5)
        owner[poly(mark['tailOutline'])]=5
    inside = cv2.distanceTransform(np.uint8(alpha>110),cv2.DIST_L2,5)
    layers = []
    for i in range(6):
        keep = owner==i
        seeds = keep & (alpha>100)
        dist, nearest = cv2.distanceTransformWithLabels(np.uint8(~seeds), cv2.DIST_L2, 5,
                                                        labelType=cv2.DIST_LABEL_PIXEL)
        colors = np.zeros((nearest.max()+1,4),np.uint8)
        colors[nearest[seeds]] = rgba[seeds]
        pad = (owner>i) & (dist<11) & (inside>2)
        if i in (2,3):
            kx,ky,_,_ = mark['legs'][i-2]
            # Extend the hidden thigh upward under the front of the garment,
            # but keep the visible calf and shoe at their painted width.
            pad &= (y<ky+1) & (abs(x-kx)<4.6)
        piece = np.zeros_like(rgba)
        piece[pad] = colors[nearest[pad]]
        piece[keep] = rgba[keep]
        layers.append(Image.fromarray(piece))
    # Between moving parts, inpaint exposed interior pixels only. Outer hair,
    # hems, and shoes retain fully transparent space behind their outlines.
    boundary = np.zeros_like(alpha)
    for i in range(6):
        boundary |= cv2.morphologyEx(np.uint8(owner==i),cv2.MORPH_GRADIENT,np.ones((3,3),np.uint8))
    proximity = cv2.distanceTransform(np.uint8(boundary==0),cv2.DIST_L2,5)
    backing = rgba.copy()
    seam = np.clip((inside-3)/4,0,1) * np.clip((14-proximity)/4,0,1)
    # Below each knee the original limb has left this spot. Avoid leaving
    # a sliver of the old stocking or foot when the free leg swings away.
    seam[(owner==2) & (y>mark['legs'][0][1]-1)] = 0
    seam[(owner==3) & (y>mark['legs'][1][1]-1)] = 0
    backing[:,:,3] = np.uint8(alpha * seam)
    return layers, Image.fromarray(backing), [[round(a,2), round(b,2)] for a,b in pivots]


def rotated(drawing, angles):
    layers, backing, pivots = drawing
    result = backing.copy()
    for layer, angle, pivot in zip(layers, angles, pivots):
        result.alpha_composite(layer.rotate(-angle, Image.Resampling.BICUBIC, center=tuple(pivot)) if angle else layer)
    return result


def motion_frames(base, image, rig):
    def frame(index):
        x, y = (index%8)*W, (index//8)*H
        return base.crop((x,y,x+W,y+H))
    # The first four drawings capture the common catch. Feet first leave the
    # floor at the switch to the independently painted suspension key.
    def reaction(dx, dy):
        return rotated(rig, [dx*8+dy*4, dx*7.4-dy*4, dx*9+dy*6,
                             dx*7.74-dy*6.48, dx*5+dy*2, 0])
    result = [frame(i) for i in (0,9,10,11)]
    result += [reaction(0,-t) for t in (.85,.58,.28)] + [image]
    result += [image] + [reaction(0,v) for v in (-.30,-.64,-1,.25,.52,.78,1)]
    for sign in (-1,1):
        result += [reaction(sign*x,y) for x,y in
                   ((.25,0),(.52,0),(.82,0),(1.12,0),(.54,-.63),(1,-.85),(.54,.63),(1,.85))]
    return result + [image, reaction(0,-1)] + [frame(i) for i in (42,43,44,45,46,0)]


def build(key, marks, meta):
    with Image.open(RELEASE / meta['src'].lstrip('/')) as base:
        base = base.convert('RGBA')
    poses = [base.crop((0,H*2,W,H*3))]
    for name, mark in zip(('dangle','balance'), marks[1:]):
        path = KEYS / f'{key}-{name}.png'
        with Image.open(path) as source:
            poses.append(register(source.convert('RGBA'), mark, meta['eyes']))
    layers = Image.new('RGBA', (W*6,H*4))
    variants = Image.new('RGBA', (W*8,H*10))
    hinges = []
    for j,(pose,mark) in enumerate(zip(poses,marks)):
        rig = separate(pose,mark)
        hinges.append(rig[2])
        for i,piece in enumerate(rig[0]):
            if not piece.getbbox():
                raise ValueError(f'{key}/{j}: empty layer {i}')
            layers.paste(piece,(i*W,j*H))
        layers.paste(rig[1],(j*W,3*H))
        if j:
            for i, frame in enumerate(motion_frames(base,pose,rig)):
                l,t,r,b = bounds(frame)
                if min(l,t,W-r,H-b)<2:
                    raise ValueError(f'{key}/{j}/{i} reaches atlas boundary')
                variants.paste(frame,((i%8)*W,((j-1)*5+i//8)*H))
    return variants,layers,hinges


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--only', nargs='+')
    args=parser.parse_args()
    marks=read_json(KEYS/'landmarks.json')
    base=read_json(OFFICE/'actorPoseAtlas.generated.json')
    targets=args.only or sorted(marks)
    families=(('pickup-variants','actorPickupAtlas',8,80), ('pickup-layers','actorPickupLayers',6,24))
    index_paths=[OFFICE/(label+'.generated.json') for _,label,_,_ in families]
    indexes=[read_json(path) if path.exists() else {} for path in index_paths]
    records=[]
    for key in targets:
        variants,layers,pivots=build(key,marks[key],base[key])
        for sheet,index,(folder,_,cols,count) in zip((variants,layers),indexes,families):
            buf=io.BytesIO()
            sheet.save(buf,format='PNG',compress_level=6)
            data=buf.getvalue()
            digest=sha256(data).hexdigest()
            dest=ART/folder/f'{key}.{digest[:12]}.png'
            for root in (RELEASE,ROOT/'public'):
                (root/dest).parent.mkdir(parents=True,exist_ok=True)
                (root/dest).write_bytes(data)
            m={k:base[key][k] for k in ('cell','figureHeight','foot','grip')}
            m.update(src='/'+dest.as_posix(),sha256=digest,columns=cols,count=count)
            if folder=='pickup-layers':
                m['pivots']=pivots
            index[key]=m
            records.append(dict(path=dest.as_posix(),sha256=digest,bytes=len(data)))
        print(key,flush=True)
    manifest=ROOT/'lib/asset-manifest.json'
    previous=read_json(manifest)
    retired=[r for r in previous if Path(r['path']).parent in {ART/f[0] for f in families}
             and Path(r['path']).name.split('.')[0] in targets]
    write_json(manifest,[r for r in previous if r not in retired]+records)
    for path,index in zip(index_paths,indexes):
        write_json(path,index)
    live={r['path'] for r in records}
    for r in retired:
        if r['path'] not in live:
            for root in (RELEASE,ROOT/'public'):
                (root/r['path']).unlink(missing_ok=True)


if __name__=='__main__':
    main()
