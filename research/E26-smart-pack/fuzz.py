import random, subprocess, sys, glob, os
sp=sys.argv[1]; random.seed(26)
env=dict(os.environ, SP_PARAMS='tbits=18')
files=sorted(glob.glob(sys.argv[2]+'/td/*.json'))[:6]+['/usr/share/mime/application/json.xml','/usr/share/distro-info/debian.csv']
bad=0; n=0
for f in files:
    raw=open(f,'rb').read()[:8192]
    c=subprocess.run([sp,'c'],input=raw,capture_output=True,env=env)
    assert c.returncode==0, c.stderr
    assert subprocess.run([sp,'d'],input=c.stdout,capture_output=True,env=env).stdout==raw
    for t in range(40):
        b=bytearray(c.stdout); k=t%4
        if k==0: b=b[:random.randrange(0,len(b))]
        elif k==1:
            for _ in range(random.randrange(1,6)): b[random.randrange(len(b))]^=1<<random.randrange(8)
        elif k==2: b=bytearray(os.urandom(random.randrange(0,300)))
        else: b[0]=random.randrange(256); b[1]=random.randrange(256)
        r=subprocess.run([sp,'d'],input=bytes(b),capture_output=True,env=env); n+=1
        if r.returncode not in (0,1) or b'Sanitizer' in r.stderr or b'runtime error' in r.stderr:
            bad+=1; print('CRASH',f,k,r.returncode,r.stderr[-300:])
    # arbitrary input to the encoder with every parser
    for fm in 'njxl':
        junk=os.urandom(random.randrange(1,3000)) if fm=='n' else bytes(random.choice(b'{}[]":,<>/= \n\t-#ab1\\\'!?') for _ in range(random.randrange(1,6000)))
        r=subprocess.run([sp,'c','-f',fm],input=junk,capture_output=True,env=env); n+=1
        d=subprocess.run([sp,'d'],input=r.stdout,capture_output=True,env=env)
        if r.returncode or d.stdout!=junk or b'runtime error' in r.stderr+d.stderr:
            bad+=1; print('JUNK FAIL',fm,r.returncode,(r.stderr+d.stderr)[-300:])
print('cases',n,'failures',bad)
