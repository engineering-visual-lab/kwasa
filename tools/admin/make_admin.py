"""Admin building, Afil Gate WTP: drawings KWSP2-AFIL-ADM-A-01 .. A-20 (PDF pages 179 .. 198) -> secret/site/admin.json.

Plan metres: x east from grid F, y north from grid 1 (column centres). Grids (A-01): F 0, E 4.56, D 10.26, C 12.46, B 16.21,
A 17.31; 1 0, 2 1.50, 3 5.10, 4 6.55, 5 10.80. Wall and window positions were read off the vector drawings
(extract_admin.py, the 2nd floor sheet is drawn at 1:80 and scaled to the grid) and the plans checked by eye.
Levels (section A-A, A-08): EGL +6.50, plinth / ground floor +7.00, 1st floor +10.30, 2nd floor +13.60, roof +16.90,
parapet +17.65, stair room roof +19.90 with parapet to +20.65; slabs 175 mm.
Doors (A-11/12): D1 1200, D2 900, D3 750 uPVC, D4 1000, 2100 high. Windows (A-13 .. A-17): W1 1800, W2 1500, W3 900,
W4 1200, W5 600, W6 1600, W7 750, W8 1050, W9 975, W11 700 (1500 high, sill 900); W12 500 / W13 455 x 2500 (fixed,
fins between); W14 aluminium framed sliding glass; HW1 700 / HW2 600 x 600 high windows (sill 1800).
    python3 make_admin.py ../../secret/site"""
import json, sys

OUT = sys.argv[1]
LEVELS = dict(ground=7.00, first=10.30, second=13.60, roof=16.90)
SLAB = 0.175

# window types: width (m, as drawn), height, sill; grill verticals (fractions across) per the grill patterns
WIN = {
    'W1': dict(h=1.5, sill=0.9, grill=[0.3, 0.6]), 'W2': dict(h=1.5, sill=0.9, grill=[0.33, 0.67]),
    'W3': dict(h=1.5, sill=0.9, grill=[0.5]), 'W4': dict(h=1.5, sill=0.9, grill=[0.33, 0.67]),
    'W5': dict(h=1.5, sill=0.9, grill=[0.5]), 'W6': dict(h=1.5, sill=0.9, grill=[0.33, 0.67]),
    'W7': dict(h=1.5, sill=0.9, grill=[0.5]), 'W8': dict(h=1.5, sill=0.9, grill=[0.5]),
    'W11': dict(h=1.5, sill=0.9, grill=[0.5]), 'W12': dict(h=2.5, sill=0.35, grill=[0.5], fixed=True),
    'W13': dict(h=2.5, sill=0.35, grill=[0.5], fixed=True), 'HW1': dict(h=0.6, sill=1.8, grill=[0.5]),
    'HW2': dict(h=0.6, sill=1.8, grill=[0.5]), 'W14': dict(h=2.9, sill=0.0, grill=[], glass=True),
    'SG': dict(h=2.1, sill=0.0, grill=[], glass=True),    # aluminium sliding glass door
}


def win(t, axis, a0, a1, c):
    w = dict(WIN[t])
    w.pop('fixed', None)
    return dict(kind='window', type=t, axis=axis, a0=a0, a1=a1, c=c, sill=w['sill'], head=w['sill'] + w['h'],
                grill=WIN[t]['grill'], fixed=WIN[t].get('fixed', False), glass=WIN[t].get('glass', False))


def door(t, axis, a0, a1, c, swing, hinge='a0', double=False):
    """swing: +1 / -1 = the side (along the cross axis) the leaf opens to; hinge at a0 or a1."""
    return dict(kind='door', type=t, axis=axis, a0=a0, a1=a1, c=c, sill=0.0, head=2.1, swing=swing, hinge=hinge, double=double)


def opening(axis, a0, a1, c, head=2.1, kind='opening', **kw):
    return dict(kind=kind, axis=axis, a0=a0, a1=a1, c=c, sill=0.0, head=head, **kw)


# ---------------------------------------------------------------------------------------------------------------- walls
# shared pieces: the office (C-A, rows 2-3), the stair hall (C-B, rows 4-5) and the strip between them
OFFICE = [[12.65, 1.30, 17.55, 1.525], [17.30, 1.30, 17.55, 5.325], [12.65, 5.10, 17.55, 5.325]]
STAIR = [[12.525, 5.10, 12.675, 6.55], [16.30, 5.325, 16.425, 6.45], [12.65, 6.45, 16.425, 6.775],
         [16.30, 6.775, 16.425, 10.60], [12.65, 10.60, 16.425, 10.875]]
OFFICE_OPEN = lambda: [win('W2', 'x', 14.14, 15.64, 1.41), win('W2', 'y', 2.55, 4.05, 17.425), win('W8', 'y', 5.30, 6.35, 12.60)]
# toilets / lobby of the upper floors (D-C, rows 1-3), same on 1st and 2nd floor (A-02 / A-03)
UPPER_TOILETS = [[10.075, 0.425, 12.825, 0.575], [11.15, 0.575, 11.30, 2.425], [12.25, 0.575, 12.40, 1.425],
                 [12.65, 0.575, 12.825, 1.525], [10.075, 2.425, 12.675, 2.60], [12.525, 1.525, 12.675, 5.10],
                 [10.075, 3.775, 12.675, 3.925]]


def upper_toilet_open():
    return [win('HW1', 'x', 10.26, 10.96, 0.50), win('HW1', 'x', 11.43, 12.13, 0.50),
            door('D3', 'y', 1.725, 2.425, 10.0, +1),          # from the west room into toilet 1900 x 1100
            door('D3', 'y', 1.725, 2.425, 12.6, -1),          # from the office into toilet 1900 x 975
            door('D3', 'x', 10.30, 11.05, 3.85, -1),          # lobby -> toilet 1500 x 1200
            door('D4', 'y', 3.95, 4.95, 12.6, +1, hinge='a1')]  # lobby -> office


floors = {}
floors['ground'] = dict(
    walls=[[-0.225, -0.225, 0.025, 11.025], [0.025, -0.225, 10.475, 0.025], [10.325, 0.025, 10.475, 3.15],
           [10.475, 0.425, 12.825, 0.575], [12.65, 0.575, 12.825, 1.30], [10.475, 1.75, 12.525, 1.90],
           [12.525, 1.525, 12.675, 5.10], [10.475, 10.80, 12.525, 11.0], *OFFICE, *STAIR,
           [10.325, 5.10, 10.475, 11.025], [6.70, 0.025, 6.85, 11.35], [8.50, 0.025, 8.65, 3.15],
           [6.85, 3.00, 10.325, 3.15], [6.85, 1.68, 10.325, 1.78], [6.85, 4.625, 10.325, 4.775], [6.85, 8.25, 10.325, 8.40],
           [-0.225, 10.80, 4.50, 11.025], [4.35, 11.025, 4.50, 11.35], [4.50, 11.20, 8.65, 11.35], [8.50, 10.875, 8.65, 11.20],
           [8.65, 10.875, 10.325, 11.025]],
    openings=[win('W5', 'y', 0.20, 0.80, -0.10), win('W6', 'y', 3.30, 4.90, -0.10), win('W7', 'y', 6.78, 7.53, -0.10),
              win('W5', 'y', 10.0, 10.60, -0.10), win('W3', 'x', 3.46, 4.36, -0.10), win('W4', 'x', 4.76, 5.96, -0.10),
              win('HW1', 'x', 7.54, 8.24, -0.10), win('HW1', 'x', 8.92, 9.62, -0.10), win('HW1', 'x', 11.01, 11.71, 0.50),
              win('W2', 'x', 8.56, 10.06, 10.95), *OFFICE_OPEN(),
              door('D1', 'y', 3.15, 4.625, 6.775, -1, double=True),     # laboratory, double leaf
              door('D1', 'x', 6.85, 7.975, 4.70, +1),                    # microbiologist / chemist room
              door('D2', 'x', 6.85, 7.64, 3.075, -1), door('D2', 'x', 9.45, 10.325, 3.075, -1, hinge='a1'),  # dress rooms
              door('D2', 'x', 6.85, 7.64, 1.73, -1), door('D2', 'x', 9.45, 10.325, 1.73, -1, hinge='a1'),    # toilets
              door('D2', 'x', 10.475, 11.35, 1.825, -1),                 # toilet 1200 x 1800
              door('D1', 'y', 3.725, 4.925, 12.60, +1, hinge='a1'),      # office
              dict(win('SG', 'y', 8.38, 9.50, 10.40), kind='slide'),     # prayer room sliding door
              opening('x', 10.475, 12.525, 10.90, head=2.4, kind='gate', name='Collapsible gate')],
    rooms=[('Laboratory', 3.4, 5.5), ('Prayer room', 8.5, 9.6), ('Micro biologists / chemist room', 8.5, 6.5),
           ('Dress room (F)', 7.6, 2.4), ('Dress room (M)', 9.4, 2.4), ('Toilet (F)', 7.6, 0.9), ('Toilet (M)', 9.4, 0.9),
           ('Office room', 15.0, 3.3), ('Stair', 14.5, 8.7)],
)
floors['first'] = dict(
    walls=[[-0.225, -0.225, 0.025, 11.025], [0.025, -0.225, 10.075, 0.025], [9.925, 0.025, 10.075, 5.10],
           *UPPER_TOILETS, *OFFICE, *STAIR,
           [0.025, 5.00, 9.925, 5.175],                                    # SCADA room / corridor
           [-0.225, 6.55, 7.425, 6.80], [6.10, 6.80, 6.25, 10.80], [6.25, 8.95, 7.425, 9.075], [7.425, 6.55, 7.575, 11.35],
           [7.575, 6.55, 10.475, 6.80], [10.325, 6.80, 10.475, 10.625], [10.475, 10.60, 12.65, 10.75],
           [-0.225, 10.80, 4.50, 11.025], [4.35, 11.025, 4.50, 11.35], [4.50, 11.20, 6.85, 11.35], [6.10, 10.80, 6.85, 11.20],
           [6.85, 10.875, 7.575, 11.00], [7.575, 11.20, 8.65, 11.35], [8.50, 10.875, 8.65, 11.20], [8.65, 10.875, 10.475, 11.025]],
    openings=[win('W5', 'y', 0.20, 0.80, -0.10), win('W6', 'y', 3.30, 4.90, -0.10), win('W7', 'y', 6.78, 7.53, -0.10),
              win('W5', 'y', 10.0, 10.60, -0.10), win('W4', 'x', 4.76, 5.96, -0.10), win('W11', 'x', 7.54, 8.24, -0.10),
              win('W13', 'x', 0.20, 0.66, 10.91), *[win('W12', 'x', a, a + 0.50, 10.91) for a in (0.78, 1.41, 2.03, 2.65, 3.28)],
              win('W13', 'x', 3.91, 4.36, 10.91), win('HW1', 'x', 6.88, 7.44, 10.94), win('W2', 'x', 8.56, 10.06, 10.95),
              win('W2', 'x', 10.61, 12.11, 10.675), *OFFICE_OPEN(), *upper_toilet_open(),
              dict(win('W14', 'x', 0.17, 3.98, 5.09), kind='slide'),     # aluminium framed sliding glass (SCADA room)
              door('D1', 'x', 8.75, 9.925, 5.09, -1, hinge='a1'),        # SCADA room
              door('D1', 'x', 4.925, 6.10, 6.675, +1, hinge='a1'),       # meeting room
              door('D3', 'x', 6.40, 7.15, 6.675, +1),                    # female toilet
              door('D3', 'y', 9.90, 10.65, 6.175, +1),                   # toilet from the meeting room
              door('D4', 'x', 7.575, 8.55, 6.675, +1)],                  # office 2700 x 4100
    rooms=[('SCADA room', 5.0, 3.6), ('Meeting room', 3.0, 9.9), ('Office room', 9.0, 8.8), ('Officer room', 15.0, 3.3),
           ('Stair', 14.5, 8.7)],
)
floors['second'] = dict(
    walls=[[-0.225, -0.225, 0.025, 11.025], [0.025, -0.225, 10.075, 0.025], [9.925, 0.025, 10.075, 5.10],
           [9.925, 5.10, 10.475, 5.325], [10.325, 5.325, 10.475, 10.60], *UPPER_TOILETS, *OFFICE, *STAIR,
           [10.475, 10.60, 12.65, 10.83],
           [-0.225, 10.80, 4.50, 11.025], [4.35, 11.025, 4.50, 11.35], [4.50, 11.20, 6.11, 11.35], [6.11, 10.80, 6.855, 11.35],
           [6.855, 10.875, 7.575, 11.00], [7.44, 11.00, 8.65, 11.35], [8.50, 10.875, 8.65, 11.00], [8.65, 10.875, 10.475, 11.025]],
    openings=[win('W5', 'y', 0.20, 0.80, -0.10), win('W6', 'y', 3.30, 4.90, -0.10), win('W7', 'y', 6.77, 7.53, -0.10),
              win('W5', 'y', 10.0, 10.60, -0.10), win('W1', 'x', 1.38, 3.18, -0.10), win('W4', 'x', 4.76, 5.96, -0.10),
              win('W11', 'x', 7.54, 8.24, -0.10),
              win('W13', 'x', 0.20, 0.66, 10.91), *[win('W12', 'x', a, a + 0.50, 10.91) for a in (0.78, 1.41, 2.03, 2.65, 3.28)],
              win('W13', 'x', 3.91, 4.36, 10.91), win('W5', 'x', 6.88, 7.44, 10.94), win('W2', 'x', 8.56, 10.06, 10.95),
              win('W2', 'x', 10.61, 12.12, 10.70), *OFFICE_OPEN(), *upper_toilet_open(),
              dict(win('SG', 'y', 5.35, 6.65, 10.40), kind='slide')],    # conference room sliding door
    rooms=[('Conference room', 5.0, 5.4), ('Office room', 15.0, 3.3), ('Stair', 14.5, 8.7)],
)

# slabs (outline of the building), the stair well (flights from the west, landing at the east), the roof
SLABS = [[-0.225, -0.225, 10.475, 11.025], [4.35, 11.025, 8.65, 11.35], [10.475, 0.425, 12.825, 11.025],
         [12.65, 1.30, 17.55, 5.325], [12.525, 5.10, 16.425, 10.875]]
STAIRWELL = [13.0, 6.775, 16.30, 10.60]
COLUMNS = [[0.0, 0.0], [0.0, 5.10], [0.0, 10.80], [4.56, 0.0], [4.56, 5.10], [4.56, 10.80], [10.26, 0.0], [10.26, 5.10],
           [10.26, 10.80], [12.46, 1.50], [12.46, 5.10], [12.46, 6.55], [12.46, 10.80], [16.21, 6.55], [16.21, 10.80],
           [17.31, 1.50], [17.31, 5.10]]
# stair room on the roof (A-08 section A-A): over the stair and the passage, MS door to the roof, top +19.90
STAIR_ROOM = dict(walls=[[10.325, 5.10, 10.475, 10.875], [10.475, 10.60, 16.425, 10.875], [16.30, 6.775, 16.425, 10.60],
                         [12.65, 6.45, 16.425, 6.775], [12.525, 5.10, 12.675, 6.55], [10.475, 5.10, 12.525, 5.25]],
                  door=dict(kind='door', type='MS', axis='x', a0=11.0, a1=12.0, c=5.175, sill=0.0, head=2.1, swing=-1, hinge='a0', double=False),
                  slab=[[10.325, 5.10, 12.675, 10.875], [12.675, 6.45, 16.425, 10.875]], top=19.90)



def parapet_rects(rects, t=0.125, S=0.025):
    """The roof parapet: a band t wide inside the outline of the union of the slab rectangles, as rectangles."""
    import numpy as np
    from scipy import ndimage as nd
    x0 = min(r[0] for r in rects) - 0.5
    y0 = min(r[1] for r in rects) - 0.5
    W = int((max(r[2] for r in rects) - x0 + 0.5) / S)
    H = int((max(r[3] for r in rects) - y0 + 0.5) / S)
    m = np.zeros((H, W), bool)
    for a, b, c, d in rects:
        m[int(round((b - y0) / S)):int(round((d - y0) / S)), int(round((a - x0) / S)):int(round((c - x0) / S))] = True
    band = m & ~nd.binary_erosion(m, np.ones((2 * int(t / S) + 1, 2 * int(t / S) + 1)))
    out = []
    while band.any():
        # longest horizontal or vertical run first
        best = None
        for axis in (0, 1):
            b = band if axis == 0 else band.T
            for r in range(b.shape[0]):
                idx = np.nonzero(b[r])[0]
                if not len(idx):
                    continue
                for run in np.split(idx, np.nonzero(np.diff(idx) > 1)[0] + 1):
                    if best is None or len(run) > best[0]:
                        best = (len(run), axis, r, run[0], run[-1] + 1)
        _, axis, r, a, c = best
        # grow the run across (the band thickness)
        b = band if axis == 0 else band.T
        r1 = r
        while r1 + 1 < b.shape[0] and b[r1 + 1, a:c].all():
            r1 += 1
        b[r:r1 + 1, a:c] = False
        if axis == 0:
            out.append([round(x0 + a * S, 3), round(y0 + r * S, 3), round(x0 + c * S, 3), round(y0 + (r1 + 1) * S, 3)])
        else:
            out.append([round(x0 + r * S, 3), round(y0 + a * S, 3), round(x0 + (r1 + 1) * S, 3), round(y0 + c * S, 3)])
    return [q for q in out if (q[2] - q[0]) * (q[3] - q[1]) > 0.004]


PARAPET = parapet_rects(SLABS)
STAIR_ROOM['parapet'] = parapet_rects(STAIR_ROOM['slab'])

out = dict(
    source='KWSP2-AFIL-ADM-A-01 .. A-20 (Admin building, Afil Gate WTP)',
    levels=LEVELS, slab=SLAB, floors=floors, slabs=SLABS, stairwell=STAIRWELL, columns=COLUMNS, column=0.40,
    stair=dict(x0=13.0, x1=15.52, lower=[6.80, 8.60], upper=[8.80, 10.58], landing=[15.52, 16.30], risers=10),
    stairRoom=STAIR_ROOM, parapet=0.75, parapets=PARAPET,
    # north facade: concrete fins between the W12 / W13 windows over the 1st and 2nd floor (A-04 elevation-1)
    fins=[[x, 11.025] for x in (0.18, 0.72, 1.345, 1.97, 2.59, 3.215, 3.845, 4.385)],
    # sun-shade fins at the office window W2 (A-01)
    shadeFins=[[14.0, 1.0, 14.1, 1.30], [15.68, 1.0, 15.78, 1.30]],
    # exposed facing brick on the stair tower, north face, from the 1st floor to the parapet; sign board (A-04)
    brick=dict(x0=12.525, x1=16.425, y=10.875, z0=10.30, z1=17.65, sign=['Administration Building', '20 MLD SWTP']),
    furniture=dict(
        # meeting room (A-02): table 4.33 x 0.87, six chairs each side, one at each end
        meeting=dict(table=[0.64, 8.34, 4.97, 9.21], chairs=[[x, 9.62, 180] for x in (1.07, 1.77, 2.46, 3.12, 3.76, 4.45)] +
                     [[x, 7.93, 0] for x in (1.07, 1.77, 2.46, 3.12, 3.76, 4.45)] + [[0.30, 8.78, 90], [5.33, 8.78, 270]]),
        # SCADA room (A-02): eight operator desks Pc-1 in two back-to-back rows (the monitors along the middle; the last
        # number = the way the operator looks, 0 = north): the south row looks north to the video wall
        scada=dict(desks=[[2.67, 1.90, 3.50, 2.60, 180], [3.55, 1.90, 4.30, 2.60, 180], [4.39, 1.90, 5.92, 2.60, 180], [5.97, 1.90, 6.82, 2.60, 180],
                          [2.67, 1.11, 3.50, 1.77, 0], [3.55, 1.11, 4.30, 1.77, 0], [4.39, 1.11, 5.92, 1.77, 0], [5.97, 1.11, 6.82, 1.77, 0]],
                   videoWall=[4.30, 8.50, 4.97], racks=[[9.30, 2.50, 9.90, 3.10, 'SCADA server'], [9.30, 3.12, 9.90, 3.72, 'Network / firewall']],
                   ups=[[9.10, 0.10, 9.90, 0.70, 'UPS 10 kVA'], [9.10, 0.75, 9.90, 1.35, 'Battery bank']],
                   panels=[[0.025, 1.00, 0.45, 1.80, 'PLC / RTU master'], [0.025, 1.90, 0.45, 2.70, 'Communication (fibre / radio)']],
                   printer=[7.20, 0.10, 8.40, 0.70], ac=[[1.50, 0.025], [6.60, 0.025]]),
    ),
    # sanitary fittings (A-01 .. A-03): [x, y, facing deg (0 = north)], basins and commodes
    fittings=dict(
        ground=dict(wc=[[8.07, 0.45, 0], [9.07, 0.45, 0], [11.69, 0.80, 0]], basin=[[7.12, 0.30, 0], [10.10, 0.60, 270], [10.74, 0.80, 0]]),
        first=dict(wc=[[10.60, 0.95, 0], [11.75, 0.95, 0], [11.80, 3.30, 270], [6.85, 7.20, 0], [6.85, 10.30, 180]],
                   basin=[[10.40, 2.10, 90], [12.10, 2.10, 270], [11.10, 3.50, 90], [7.20, 8.60, 270]]),
        second=dict(wc=[[10.60, 0.95, 0], [11.75, 0.95, 0], [11.80, 3.30, 270]], basin=[[10.40, 2.10, 90], [12.10, 2.10, 270], [11.10, 3.50, 90]]),
    ),
)


def electrical():
    """Lighting layouts KWSP2-AWTR-AB-AE-01/03/07 (PDF p235 / p238 / p241, lights.json from extract_lights.py): tube lights
    and ceiling fans under the slab, switch boards and wall lights on the nearest wall face (with the way they face), and each
    fitting on the switch board of its room (the nearest board that is not behind a wall)."""
    L = json.load(open(__file__.rsplit('/', 1)[0] + '/lights.json'))
    res = {}
    for f, d in L.items():
        walls = floors[f]['walls']

        def snap(x, y):
            best = None
            for r in walls:
                dx = max(r[0] - x, 0, x - r[2])
                dy = max(r[1] - y, 0, y - r[3])
                dd = (dx * dx + dy * dy) ** 0.5
                if best is None or dd < best[0]:
                    best = (dd, r)
            r = best[1]
            if r[2] - r[0] < r[3] - r[1]:  # a wall along y: on its east or west face
                e = x > (r[0] + r[2]) / 2
                return [r[2] if e else r[0], min(max(y, r[1] + 0.1), r[3] - 0.1), 1 if e else -1, 0]
            n = y > (r[1] + r[3]) / 2
            return [min(max(x, r[0] + 0.1), r[2] - 0.1), r[3] if n else r[1], 0, 1 if n else -1]

        def crosses(a, b):
            # does the segment a-b pass through a wall (sampled every 5 cm, the ends excepted)?
            n = max(2, int(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5 / 0.05))
            for i in range(2, n - 1):
                t = i / n
                x, y = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
                if any(r[0] < x < r[2] and r[1] < y < r[3] for r in walls):
                    return True
            return False

        sbs = [[*snap(x, y), name] for x, y, name in d['switches'] if name.startswith('SB')]
        db = [[*snap(x, y), name] for x, y, name in d['switches'] if name.startswith('DB')]

        def board(x, y):
            p = (x, y)
            order = sorted(range(len(sbs)), key=lambda i: (sbs[i][0] - x) ** 2 + (sbs[i][1] - y) ** 2)
            for i in order:
                s = sbs[i]
                if not crosses(p, (s[0] + s[2] * 0.1, s[1] + s[3] * 0.1)):
                    return i
            return order[0]

        BX0, BY0, BX1, BY1 = -0.225, -0.225, 17.55, 11.35
        wl = []
        for x, y in d['lights']:
            q = snap(x, y)
            out_ = not (BX0 < x < BX1 and BY0 < y < BY1)
            wl.append([round(q[0], 3), round(q[1], 3), q[2], q[3], -1 if out_ else board(q[0] + q[2] * 0.2, q[1] + q[3] * 0.2)])
        res[f] = dict(
            boards=[[round(s[0], 3), round(s[1], 3), s[2], s[3], s[4]] for s in sbs],
            db=[[round(s[0], 3), round(s[1], 3), s[2], s[3], s[4]] for s in db],
            tubes=[[x, y, a, board(x, y)] for x, y, a in d['tubes']],
            fans=[[x, y, board(x, y)] for x, y in d['fans']],
            wall=wl,
        )
    return res


out['electrical'] = electrical()
json.dump(out, open(OUT + '/admin.json', 'w'), indent=1)
print('admin.json:', {k: (len(v['walls']), len(v['openings'])) for k, v in floors.items()})
