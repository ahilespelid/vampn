precision highp float;
uniform vec2 uO; uniform float uN; uniform int uS; uniform vec3 uZ; uniform float uMini,uV; uniform vec3 uB0,uB1,uB2;
float mat; // материал ближайшей поверхности
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
float ell(vec3 p,vec3 r){float a=length(p/r),b=length(p/(r*r));return a*(a-1.)/b;}
float seg(vec3 p,vec3 a,vec3 b,float r,float s){vec3 q=p-a,d=b-a;float h=clamp(dot(q,d)/dot(d,d),0.,1.);return length(q-d*h)-mix(r,s,h);}
float sg2(vec2 p,vec2 a,vec2 b){vec2 q=p-a,d=b-a;return length(q-d*clamp(dot(q,d)/dot(d,d),0.,1.));}
mat2 rot(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
void hit(inout float d,float e,float m){if(e<d){d=e;mat=m;}}
/* где голова и как повёрнута */
vec3 toHead(vec3 p){
  if(uS==0){p-=vec3(0.,.02,0.);p.xy=rot(-.07)*p.xy;p/=1.10;}
  else if(uS==1){p-=vec3(0.,.30,.05);p.xy=rot(.05)*p.xy;p/=.90;}
  else if(uS==2){p-=uV<.5?vec3(.04,.27,.06):vec3(0.,.06,.05);p.xy=rot(uV<.5?.13:-.06)*p.xy;p/=uV<.5?.86:1.03;}
  else {p-=vec3(0.,.12,.05);p.xy=rot(.06)*p.xy;p.y=-p.y;p/=.92;}
  return p;}
float kHead(){return uS==0?1.10:uS==1?.90:uS==2?(uV<.5?.86:1.03):.92;}
float lips(float x){return -.37+.75*x*x;}
/* рот - вдавленная область лица: край, клыки, язык */
float mouth(vec2 q){return max((q.y-lips(q.x))*.8,(length(vec2(q.x/.43,(q.y+.33)/.33))-1.)*.30);}
float fang(vec2 q){float x=abs(abs(q.x)-.225),h=(lips(.225)+.02-q.y)/.19;return max(x-.068*(1.-h),h-1.);}
float head(vec3 q){
  float d=1e3,ax=sqrt(q.x*q.x+.0025);vec3 m=vec3(ax,q.y,q.z);
  float s=ell(q-vec3(0.,.05,0.),vec3(.84,.79,.72));
  s=smin(s,ell(m-vec3(.32,-.25,.16),vec3(.54,.42,.52)),.32);
  float s2=s;if(q.z>.1){float M=mouth(q.xy);s2=s+.085*smoothstep(.012,-.05,M)-.055*smoothstep(.012,-.022,fang(q.xy))*smoothstep(.0,-.03,M);s2*=.8;hit(d,s2,M<0.?5.:1.);}else hit(d,s2,1.);
  vec3 e=m-vec3(.325,.16,.47);bool wk=uS==2&&uV<.5&&q.x>0.;hit(d,ell(e,vec3(.315,.345,.28)),3.);if(wk){hit(d,ell(e,vec3(.330,.360,.295)),1.);vec3 z=e;float ar=1e3;vec3 o=vec3(-.235,-.07,.0);for(int i=1;i<7;i++){float h=float(i)/6.;float X=mix(-.235,.235,h),Y=-.07+.16*(1.-pow((X)/.235,2.));vec3 n=vec3(X,Y,.30*sqrt(max(0.,1.-X*X/.109-Y*Y/.13)));if(i==1)o.z=.30*sqrt(1.-.055/.109-.0049/.13);ar=min(ar,seg(z,o,n,.030,.030));o=n;}hit(d,ar,8.);}
  float lid=max(ell(e,vec3(.332,.362,.297)),-(e.y-.285+1.1*e.x*e.x));hit(d,lid-.008,1.);
  float low=max(ell(e,vec3(.340,.370,.305)),e.y+.265);hit(d,low-.006,1.);
  float br=1e3;{vec3 A=vec3(.16,.640,.61),B=vec3(.36,.80,.54),C=vec3(.58,.62,.42),o=A;for(int i=1;i<7;i++){float h=float(i)/6.;vec3 z=mix(mix(A,B,h),mix(B,C,h),h);br=min(br,seg(m,o,z,.056*(1.-.55*(h-.166)),.056*(1.-.55*h)));o=z;}}hit(d,br,8.);
  hit(d,smin(ell(m-vec3(.05,-.10,.76),vec3(.10,.085,.09)),ell(q-vec3(0.,-.075,.775),vec3(.12,.075,.09)),.05),4.);
  /* уши: чашей вперёд */
  vec3 w=m-vec3(.47,.50,-.04);w.xy=rot(-.62)*w.xy;w.y-=.46;w.xz=rot(.30)*w.xz;
  float v=length(vec2(abs(w.x)+.30,w.y+.0))-.72;v=max(v,-w.y-.62);float z=w.z-.75*w.x*w.x+.10*w.y*w.y;
  float inn=smoothstep(-.055,-.13,v);vec2 u=vec2(v+.05,abs(z+.0)-.05);float ea=(min(max(u.x,u.y),0.)+length(max(u,0.))-.05)*.72;if(z>0.)ea+=.045*inn;
  float ss=smin(ea,s,.10);if(ea<d){d=min(d,ea);mat=(inn>.35&&z>0.)?2.:1.;}else if(ss<d&&ss<s2)d=min(d,ss+.0);
  /* чубчик */
  float t=1e3;for(int k=0;k<3;k++){float K=float(k);vec3 A=vec3(-.10+.10*K,.74,.12),B=vec3(-.16+.15*K,1.02+.06*K,.20),C=vec3(-.40+.20*K,1.04+.13*K,.26),o=A;for(int i=1;i<6;i++){float h=float(i)/5.;vec3 z=mix(mix(A,B,h),mix(B,C,h),h);t=min(t,seg(q,o,z,.082*(1.-(h-.2)*.95),.082*(1.-h*.95)));o=z;}}
  hit(d,t,1.);
  return d;}
/* раскрытое крыло */
float cross2(vec2 a,vec2 b){return a.x*b.y-a.y*b.x;}
float edge(vec2 p,vec2 a,vec2 b){vec2 d=normalize(b-a);return cross2(d,p-a);}
float wings(vec3 p,inout float d){
  vec3 q=vec3(abs(p.x),p.y,p.z);q.z+=.30*(q.x-.3)*(q.x-.3)-.02;
  vec2 S=vec2(.18,-.42),W=vec2(.80,.10),A=vec2(1.42,-.02),B=vec2(1.30,-.56),C=vec2(.90,-.86),H=vec2(.22,-.92);
  float f=max(max(-edge(q.xy,A,W),-edge(q.xy,W,S)),q.x>.2?-1.:.2-q.x);
  f=max(f,-edge(q.xy,B,A));f=max(f,-edge(q.xy,C,B));f=max(f,-edge(q.xy,H,C));
  f=max(f,.345-length(q.xy-vec2(1.60,-.32)));f=max(f,.33-length(q.xy-vec2(1.25,-.90)));f=max(f,.42-length(q.xy-vec2(.56,-1.15)));
  float fold=.03*sin(q.x*9.+q.y*5.);vec2 u=vec2(f,abs(q.z+fold)-.012);float e=(min(max(u.x,u.y),0.)+length(max(u,0.))-.018)*.75;hit(d,e,9.);
  float r=seg(q,vec3(S,0.),vec3(W,0.),.085,.055);r=min(r,seg(q,vec3(W,0.),vec3(A,0.),.05,.018));r=min(r,seg(q,vec3(W,0.),vec3(B,0.),.045,.016));r=min(r,seg(q,vec3(W,0.),vec3(C,0.),.045,.016));hit(d,r*.85,1.);
  hit(d,seg(q,vec3(W,.02),vec3(W+vec2(.04,.17),.05),.045,.006),11.);
  return d;}
/* крылья плащом: закутался */
void cloak(vec3 p,inout float d){
  float x=p.x,ax=abs(x);float b=ell(p-vec3(0.,-.95,0.),vec3(.98,.92,.70));
  vec2 sh=vec2(.80*sign(x),-.28);float a=atan(p.x-sh.x,-(p.y-sh.y))*sign(x);
  float rib=pow(abs(cos(a*5.2+.3)),10.);float fr=smoothstep(-.1,.35,p.z);
  float over=smoothstep(-.012,.012,x+.16*(p.y+.5)-.05);b-=(.040*rib+.045*over)*fr;hit(d,b*.72,9.);
  vec3 m=vec3(ax,p.y,p.z);hit(d,seg(m,vec3(.58,-.50,.36),vec3(.86,-.27,.24),.17,.10),9.);hit(d,seg(m,vec3(.86,-.24,.25),vec3(.95,.02,.28),.055,.006),11.);}
float text2(vec2 p){
  p=(p-vec2(0.,-1.13))/.385;float d=1e3;vec2 q=p+vec2(2.36,0.);float h=.5;
  d=min(d,min(sg2(q,vec2(-.44,h+.10),vec2(0.,-h)),sg2(q,vec2(.44,h+.10),vec2(0.,-h))));
  q=p+vec2(1.24,0.);d=min(d,min(min(sg2(q,vec2(-.38,-h),vec2(0.,h)),sg2(q,vec2(.38,-h),vec2(0.,h))),sg2(q,vec2(-.22,-.18),vec2(.22,-.18))));
  q=p+vec2(.0,0.);vec2 m=vec2(abs(q.x),q.y);d=min(d,min(sg2(m,vec2(.42,-h),vec2(.42,h)),sg2(m,vec2(.42,h),vec2(0.,-.08))));
  q=p-vec2(.96,0.);d=min(d,sg2(q,vec2(0.,-h),vec2(0.,h)));d=min(d,min(sg2(q,vec2(0.,h),vec2(.26,h)),sg2(q,vec2(0.,-.06),vec2(.26,-.06))));{vec2 c=q-vec2(.26,.22);d=min(d,c.x>0.?abs(length(c)-.28):1e3);}
  q=p-vec2(2.24,0.);d=min(d,min(min(sg2(q,vec2(-.36,-h),vec2(-.36,h)),sg2(q,vec2(.36,-h),vec2(.36,h))),sg2(q,vec2(-.36,h),vec2(.36,-h))));
  return d*.385;}
float map(vec3 p){
  float d=1e3;mat=0.;vec3 q=toHead(p);float b=length(q-vec3(0.,.25,0.))-1.75;
  if(b>.3)d=min(d,b*kHead());else{float h=head(q)*kHead();if(h<d)d=h;}
  float keep=mat;
  if(uS==1){cloak(p,d);vec3 k=p-vec3(0.,-.66,.86);k.xy=rot(-.10)*k.xy;vec3 u=abs(k)-vec3(.25,.19,.09);float bx=length(max(u,0.))+min(max(u.x,max(u.y,u.z)),0.)-.07;hit(d,bx,13.);
    vec3 h=k-vec3(0.,.24,0.);float R=.17;float tr=h.y>0.?length(vec2(length(h.xy)-R,h.z)):length(vec2(abs(h.x)-R,h.z));if(h.y<-.1)tr=1e3;hit(d,tr-.055,14.);
    vec3 a=vec3(abs(p.x),p.y,p.z);hit(d,seg(a,vec3(.62,-.62,.50),vec3(.38,-.66,.98),.10,.045),9.);hit(d,seg(a,vec3(.38,-.66,.99),vec3(.22,-.60,1.06),.042,.006),11.);}
  if(uS==2){hit(d,ell(p-vec3(0.,-.48,0.),vec3(.42,.46,.36)),1.);{vec3 a=vec3(abs(p.x),p.y,p.z);for(int i=0;i<3;i++){float k=float(i)-1.;hit(d,seg(a,vec3(.17+.05*k,-.88,.24),vec3(.17+.085*k,-.93,.42),.045,.012),11.);}}{float e=1e3,k=mat;vec3 w=p;if(p.x>0.){w.xy-=vec2(.22,-.40);w.xy=rot(.42)*w.xy;w.xy+=vec2(.22,-.40);}wings((w-vec3(0.,-.02,-.10))/1.10,e);if(uV<.5&&uMini<1.5&&e*1.10<d)d=e*1.10;else mat=k;}}
  if(uS==3){vec3 r=vec3(p.x,-p.y,p.z)-vec3(0.,-.36,0.);cloak(r,d);}
  if(uS==0){hit(d,ell(p-vec3(0.,-.95,-.05),vec3(.55,.55,.40)),1.);vec3 w=(p-vec3(0.,-.12,-.30))/1.22;float e=1e3;float k0=mat;wings(w,e);if(e*1.22<d)d=e*1.22;else mat=k0;}
  float zt=p.z-1.02;if(uMini>.5)return d;if(abs(p.y+1.15)<.75){float t=text2(p.xy);hit(d,length(vec2(t,zt*.85))-.074,10.);vec2 u=vec2(t-.118,abs(zt+.10)-.04);hit(d,min(max(u.x,u.y),0.)+length(max(u,0.))-.03,12.);}else hit(d,abs(p.y+1.15)-.55,12.);
  return d;}
vec3 nor(vec3 p){vec2 e=vec2(.0012,0.);return normalize(vec3(map(p+e.xyy)-map(p-e.xyy),map(p+e.yxy)-map(p-e.yxy),map(p+e.yyx)-map(p-e.yyx)));}
float shad(vec3 p,vec3 l){float r=1.,t=.03;for(int i=0;i<34;i++){float h=map(p+l*t);r=min(r,9.*h/t);t+=clamp(h,.02,.14);if(r<.01||t>3.)break;}r=clamp(r,0.,1.);return r*r*(3.-2.*r);}
float occ(vec3 p,vec3 n){float o=0.,s=1.;for(int i=1;i<6;i++){float h=.05*float(i);o+=(h-map(p+n*h))*s;s*=.78;}return clamp(1.-1.9*o,0.,1.);}
vec3 env(vec3 d){vec3 c=mix(uB2*.35,uB0*.9,smoothstep(-.7,.8,d.y));
  c+=vec3(3.6,3.5,3.3)*smoothstep(.80,.90,dot(d,normalize(vec3(-.55,.75,.62))));
  c+=uB0*1.8*smoothstep(.55,.75,d.x)*smoothstep(-.5,.1,d.y)*smoothstep(.6,.2,d.z);
  c+=vec3(1.1)*smoothstep(.93,.97,dot(d,normalize(vec3(.62,.35,.75))));return c;}
vec3 back(vec2 u){float r=length(u-vec2(0.,.35));vec3 c=mix(uB0,uB1,smoothstep(.1,1.35,r));c=mix(c,uB2,smoothstep(1.1,2.5,r));return c;}
vec3 render(vec2 u){
  vec3 ro=vec3(0.,.0,8.),rd=normalize(vec3(u,-8.));vec3 col=back(u);float t=5.4;bool ok=false;
  for(int i=0;i<150;i++){float h=map(ro+rd*t);if(h<.0011){ok=true;break;}t+=h*.82;if(t>10.5)break;}
  if(ok){vec3 p=ro+rd*t;map(p);float m=mat;vec3 n=nor(p),r=reflect(rd,n);float f=pow(1.-max(dot(n,-rd),0.),4.),ao=occ(p,n);
    vec3 L=normalize(vec3(-.55,.85,.80)),c=vec3(.050,.058,.105);float gl=.09,sheen=1.,sss=0.;
    vec3 q=toHead(p);
    if(m==1.){float v=smoothstep(.2,-.9,q.y);c=mix(c,vec3(.028,.032,.062),v*.7);}
    if(uS==2&&m==1.){float g=length((p.xy-vec2(0.,-.56))/vec2(.26,.32));if(p.z>.15&&p.y<-.22)c=mix(c,vec3(.24,.27,.42),smoothstep(1.,.55,g));}
    if(m==2.){c=vec3(.86,.22,.32);gl=.05;sheen=.2;sss=.14;}
    if(m==4.){c=vec3(.95,.27,.38);gl=.35;sheen=.2;vec2 k=vec2(abs(q.x)-.050,(q.y+.115)*.75);c=mix(vec3(.28,.04,.09),c,smoothstep(.020,.030,length(k)));}
    if(m==5.){float M=mouth(q.xy);c=mix(vec3(.42,.02,.07),vec3(.10,.004,.02),smoothstep(0.,-.09,M));gl=.05;sheen=0.;
      float T=length(vec2(q.x/.25,(q.y+.66)/.17))-1.;c=mix(c,vec3(.93,.20,.30),smoothstep(.03,-.03,T));
      float F=fang(q.xy);if(F<.012){c=mix(vec3(1.,.97,.92),c,smoothstep(-.004,.010,F));gl=.25;sss=.10;}}
    if(m==6.){c=vec3(1.,.97,.92);gl=.4;sheen=.1;sss=.12;}
    if(m==7.){c=vec3(.90,.16,.26);gl=.22;sheen=.1;sss=.15;}
    if(m==8.){c=vec3(.018,.02,.035);gl=.10;sheen=.4;}
    if(m==9.){if(uS==1||uS==3){c=vec3(.085,.10,.20);gl=.16;sheen=.8;}else{c=vec3(.50,.10,.20);gl=.14;sheen=.35;sss=.12;}}
    if(m==10.){c=vec3(1.,.985,.96);gl=.30;sheen=.1;sss=.10;}
    if(m==11.){c=vec3(.95,.90,.84);gl=.4;sheen=.1;}
    if(m==12.){c=vec3(.045,.06,.13);gl=.10;sheen=.3;}
    if(m==13.){vec3 k=p-vec3(0.,-.66,.86);k.xy=rot(-.10)*k.xy;c=mix(vec3(1.,.50,.02),vec3(1.,.72,.10),smoothstep(-.25,.25,k.y));gl=.7;sheen=.2;float H=min(length(k.xy-vec2(0.,.05))-.058,max(abs(k.x)-.028,abs(k.y+.045)-.08));c=mix(vec3(.10,.03,.02),c,smoothstep(-.004,.008,H));}
    if(m==14.){c=vec3(.75,.80,.90);gl=1.1;sheen=.3;}
    if(m==3.){float sx=q.x<0.?-1.:1.;vec3 e=normalize((q-vec3(.325*sx,.16,.47))/vec3(.315,.345,.28));vec3 g=normalize(vec3(-.13*sx,-.02,1.));if(uS==3)g.y=.02;float a=acos(clamp(dot(e,g),-1.,1.));
      c=vec3(.97,.97,1.);vec3 ir=mix(vec3(1.,.80,.18),vec3(.95,.40,.02),smoothstep(-.35,.45,(uS==3?-1.:1.)*(e.y-g.y)));ir*=.88+.12*sin(atan(e.y-g.y,e.x-g.x)*26.);
      ir=mix(ir,vec3(.35,.10,.01),smoothstep(.56,.69,a));c=mix(c,ir,smoothstep(.715,.69,a));c=mix(c,vec3(.012,.01,.02),smoothstep(.425,.40,a));gl=.5;sheen=0.;sss=.18;}
    float dif=max(dot(n,L),0.)*mix(1.,shad(p+n*.01,L),.85);float wrap=.5+.5*dot(n,L);
    vec3 amb=mix(uB2*.55,uB0*1.0,.5+.5*n.y)*.75+.18;
    vec3 lit=c*(dif*vec3(1.75,1.68,1.58)+amb*.72*ao+sss*wrap*vec3(1.6,1.1,1.0));
    lit+=env(r)*(gl*.35+f*.55*(gl+.25))*mix(.35,1.,ao);
    float rim=pow(1.-max(dot(n,-rd),0.),2.6);lit+=(c*1.6+uB0*.45)*rim*sheen*mix(.4,1.,ao)*smoothstep(-.6,.5,n.y+abs(n.x)*.6);
    if(m==3.){float sx=q.x<0.?-1.:1.,up=uS==3?-1.:1.;vec2 e=(q.xy-vec2(.325*sx-.045*sx,.16));lit+=vec3(2.2)*smoothstep(.075,.055,length((e-vec2(-.085,.085*up))*vec2(1.,.9)));lit+=vec3(.9)*smoothstep(.040,.028,length(e-vec2(.085,-.10*up)));}
    col=lit;}
  if(uS==2&&uMini>.5&&uMini<1.5){float l=length(u-uZ.yz)/uZ.x;col=mix(col,vec3(.80,.97,1.),smoothstep(.055,.03,abs(l-1.60)));}
  if(uS==2&&uMini<.5){/* защитный пузырь */vec2 c=u-vec2(0.,.14);float R=1.55,l=length(c);if(l<R){float z=sqrt(R*R-l*l)/R;float f=pow(1.-z,2.6);vec3 n=vec3(c/R,z);
      vec3 ir=.5+.5*cos(6.283*(vec3(0.,.33,.67)+z*1.5+n.y*.35));col=mix(col,mix(uB0*1.3,ir*1.4,.45),f*.80);
      vec2 a=vec2(atan(n.y,n.x),l/R);col+=vec3(1.7)*smoothstep(.055,.02,abs(a.y-.86))*smoothstep(.40,.12,abs(a.x-2.25));col+=vec3(1.)*smoothstep(.03,.01,abs(a.y-.90))*smoothstep(.30,.15,abs(a.x+.70));}
     else col+=uB0*.35*exp(-(l-R)*14.);}
  if(uS==2&&uMini<.5){vec3 B[5];B[0]=vec3(-1.50,1.26,.15);B[1]=vec3(1.50,1.44,.11);B[2]=vec3(-1.56,-.52,.10);B[3]=vec3(1.58,-.50,.12);B[4]=vec3(1.60,1.14,.06);for(int i=0;i<5;i++){vec2 k=(u-B[i].xy)/B[i].z;float l=length(k);if(l<1.){float z=sqrt(1.-l*l);col=mix(col,vec3(.86,.98,1.)*1.5,pow(1.-z,2.)*.85+.10);col+=vec3(1.6)*smoothstep(.26,.16,length(k-vec2(-.38,.42)));}}}
  return col;}
void main(){vec3 c=vec3(0.);for(int i=0;i<2;i++)for(int j=0;j<2;j++){vec2 f=(gl_FragCoord.xy+uO+vec2(float(i),float(j))*.5-.25)/uN;c+=pow(clamp(render((f-.5)*3.5*uZ.x+uZ.yz),0.,8.),vec3(1.));}
  c/=4.;c=c*(1.+c*.10)/(1.+c*.38)*1.16;c=pow(clamp(c,0.,1.),vec3(1./2.05));float g=dot(c,vec3(.3,.59,.11));c=mix(vec3(g),c,1.16);gl_FragColor=vec4(clamp(c,0.,1.),1.);}
