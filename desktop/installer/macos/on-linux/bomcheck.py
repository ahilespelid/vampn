# Разбор Bom по устройству формата: сверка с файлами из Payload (имена, размеры, контрольные суммы cksum)
import struct,sys,os,subprocess
b=open(sys.argv[1],'rb').read(); root=sys.argv[2]
assert b[:8]==b'BOMStore'
ver,nb,io,il,vo,vl=struct.unpack('>6I',b[8:32]); n=struct.unpack('>I',b[io:io+4])[0]
blk=[struct.unpack('>II',b[io+4+8*i:io+12+8*i]) for i in range(n)]
B=lambda i:b[blk[i][0]:blk[i][0]+blk[i][1]]
assert all(o+l<=len(b) for o,l in blk)
p=vo+4; vs={}
for _ in range(struct.unpack('>I',b[vo:vo+4])[0]):
    i,l=struct.unpack('>IB',b[p:p+5]); vs[b[p+5:p+5+l].decode()]=i; p+=5+l
print('разделы',sorted(vs))
t=B(vs['Paths']); assert t[:4]==b'tree'; _,child,bs,cnt=struct.unpack('>4I',t[4:20])
i=child; depth=0
while True:
    leaf,c,fw,bw=struct.unpack('>HHII',B(i)[:12])
    if leaf: break
    i=struct.unpack('>I',B(i)[12:16])[0]; depth+=1
names={}; items=[]; pages=0
while i:
    d=B(i); leaf,c,fw,bw=struct.unpack('>HHII',d[:12]); pages+=1; assert leaf
    for k in range(c):
        i0,i1=struct.unpack('>II',d[12+8*k:20+8*k]); pid,ip2=struct.unpack('>II',B(i0)); f=B(i1); par=struct.unpack('>I',f[:4])[0]; nm=f[4:].split(b'\0')[0].decode()
        ty,_,arch,mode,u,g,mt,sz,_,ck=struct.unpack('>BBHHIIIIBI',B(ip2)[:27+0]); names[pid]=(par,nm); items.append((pid,ty,mode,u,g,sz,ck))
    i=fw
def path(pid):
    s=[]
    while pid: par,nm=names[pid]; s.append(nm); pid=par
    return '/'.join(reversed(s))
got={path(x[0]):x for x in items}; bad=0; real=['.']
for dp,ds,fs in os.walk(root):
    for x in ds+fs: real.append('./'+os.path.relpath(os.path.join(dp,x),root))
for r in real:
    if r not in got: bad+=1; print('нет в Bom',r); continue
    f=os.path.join(root,r)
    if os.path.isfile(f):
        ck,sz=subprocess.check_output(['cksum',f]).split()[:2]; g=got[r]
        if int(sz)!=g[5] or int(ck)!=g[6] or (os.stat(f).st_mode&0o7777)!=(g[2]&0o7777): bad+=1; print('не сходится',r,g,sz,ck)
print(f'записей {len(items)} (заявлено {cnt}), страниц {pages}, уровней {depth+1}, на диске {len(real)}, лишних {len(set(got)-set(real))}, расхождений {bad}')
