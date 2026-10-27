# Generates the demo maps in src/maps from ASCII: python3 scripts/genmaps.py src/maps
import json, sys
T = {'.':'plain','F':'wood','M':'mountain','=':'road','~':'sea',',':'shoal','R':'river','B':'bridge','r':'reef',
     'C':'city','b':'base','A':'airport','P':'port','H':'hq','T':'comTower'}
def build(name, rows, units, players, rules, **extra):
    grid=[r.split() for r in rows]
    h=len(grid); w=len(grid[0])
    tiles=[]
    for r in grid:
        assert len(r)==w, (name, r)
        for c in r:
            t={'terrain':T[c[0]]}
            if len(c)>1: t['owner']=None if c[1]=='-' else int(c[1])
            tiles.append(t)
    m={'formatVersion':1,'name':name,'width':w,'height':h,'tiles':tiles,
       'units':[{'type':t,'owner':o,'x':x,'y':y} for (t,o,x,y) in units],
       'players':players,'rules':rules}
    m.update(extra)
    return m
OSBM=[{'army':'orangeStar'},{'army':'blueMoon'}]
island=build('island',[
 '~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~',
 '~ , . . F . . C- . , ~ ~',
 '~ . H0 b0 . = = = . . , ~',
 '~ . C0 . . = M . F C- . ~',
 '~ C- . F . = . . . C1 . ~',
 '~ . . . M = . . b1 H1 . ~',
 '~ , . C- . = . F . . , ~',
 '~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~',
],[('infantry',0,2,4),('tank',0,4,3),('mech',0,3,6),('infantry',1,9,2),('tank',1,7,4),('artillery',1,10,5)],
 OSBM,{'base':'awds'},startingFunds=3000)
river=build('river',[
 '~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~',
 '~ P0 , . C- . R . F . C- , P1 ~ ~',
 '~ , . . . . R . . M . . , . ~',
 '~ . H0 b0 = = B = = = b1 H1 . . ~',
 '~ . C0 . F . R . F . . C1 . . ~',
 '~ A0 . . M . R . . . . . A1 . ~',
 '~ . . F . . R . . F . M . . ~',
 '~ , C- . . = B = . . C- . , . ~',
 '~ ~ , . F . R . . . . , ~ ~ ~',
 '~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~ ~',
],[('infantry',0,3,4),('recon',0,4,3),('artillery',0,2,5),('bCopter',0,3,6),
   ('infantry',1,10,4),('recon',1,9,3),('antiAir',1,12,4),('tank',1,11,6)],
 OSBM,{'base':'aw2'},startingFunds=5000,fog=True)
house=build('houseRules',[
 '. . F . C- . . . . .',
 '. H0 b0 . = . M . C- .',
 '. C0 . . = . . F . .',
 'F . . M = = = = . F',
 '. . F . . . . = . .',
 '. . C- . F . . = C1 .',
 '. C- . . M . . b1 H1 .',
 '. . . . . C- . F . .',
],[('infantry',0,3,2),('tank',0,2,4),('infantry',1,6,5),('tank',1,8,4)],
 [{'army':'greenEarth'},{'army':'yellowComet'}],
 {'base':'awds','custom':{'general':{'luck':0,'capturePoints':10},
   'units':{'infantry':{'move':4},'tank':{'cost':6000}},
   'terrains':{'city':{'income':1500}}}},startingFunds=4000)
out=sys.argv[1]
for m in (island,river,house):
    with open(f"{out}/{m['name']}.json",'w') as f: json.dump(m,f,separators=(',',':'))
    print(m['name'], m['width'], m['height'])
