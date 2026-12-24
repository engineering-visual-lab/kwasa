import pymupdf, json, math, collections
d = pymupdf.open('/mnt/project-files/W-06-Part-V-6.4-DRAWINGS.pdf'); p = d[11]
M = p.rotation_matrix
K = 0.0254 / 72 * 800   # metres per pt at 1:800
out = []
cnt = collections.Counter()
for dr in p.get_drawings():
    r = dr['rect'] * M
    # site area only (display pt): right of the label column, above the title block
    if r.x0 < 255 or r.y1 > 700 or r.x0 > 1120: continue
    pts = []
    for it in dr['items']:
        if it[0] == 'l': pts += [it[1] * M, it[2] * M]
        elif it[0] == 'c': pts += [it[1] * M, it[4] * M]
        elif it[0] == 're': rr = it[1] * M; pts += [rr.tl, rr.tr, rr.br, rr.bl]
        elif it[0] == 'qu': q = it[1]; pts += [q.ul * M, q.ur * M, q.lr * M, q.ll * M]
    col = tuple(round(c, 2) for c in dr['color']) if dr.get('color') else None
    fill = tuple(round(c, 2) for c in dr['fill']) if dr.get('fill') else None
    cnt[(col, fill)] += 1
    out.append(dict(col=col, fill=fill, w=dr.get('width'), dash=dr.get('dashes'), closed=dr.get('closePath'),
                    pts=[(round(q.x * K, 3), round(q.y * K, 3)) for q in pts], bbox=[round(v * K, 2) for v in (r.x0, r.y0, r.x1, r.y1)], n=len(dr['items'])))
json.dump(out, open('/home/user/tools/wtp/draw.json', 'w'))
for k, v in cnt.most_common(40): print(v, k)
