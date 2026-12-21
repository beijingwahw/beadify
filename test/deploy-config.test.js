'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {spawnSync}=require('node:child_process');
const probe=spawnSync('bash',['--version'],{encoding:'utf8'});
if(probe.error?.code==='ENOENT'){
  console.log('deploy config: skipped because bash is not installed');
}else{
  assert.equal(probe.status,0,'bash invocation available');
  const kit=path.join(__dirname,'../deploy/xiamen');
  for(const filename of fs.readdirSync(kit).filter(n=>n.endsWith('.sh'))){
    const p=spawnSync('bash',['-n',path.join(kit,filename)],{encoding:'utf8'});
    assert.equal(p.status,0,filename+' shell syntax');
  }
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'beadify-deploy-config-'));
  const marker=path.join(dir,'would-call-io');
  try{
    for(const name of ['ssh','scp','curl','wget','npm','tar','mktemp','install','cp','rm','systemctl','openssl','certbot','ufw','crontab','apt-get','ln']){
      fs.writeFileSync(path.join(dir,name),'#!/bin/sh\n: > "$BEADIFY_MOCK_IO_MARKER"\nexit 97\n',{mode:0o755});
    }
    const base={...process.env,PATH:dir+path.delimiter+process.env.PATH,BEADIFY_MOCK_IO_MARKER:marker,
      BEADIFY_SSH_TARGET:'',BEADIFY_ORIGIN_IP:'',LE_EMAIL:'',BASH_ENV:''};
    const run=(file,args,code,more={})=>{
      const out=spawnSync('bash',[path.join(kit,file),...args],{env:{...base,...more},cwd:dir,encoding:'utf8',timeout:10000});
      assert.equal(out.status,code,`${file} returned expected status`);
      assert.equal(fs.existsSync(marker),false,`${file} configuration-only run never reached a network, service, or file mutation command`);
      assert.doesNotMatch((out.stdout||'')+(out.stderr||''),/origin-example\.invalid|operator@example\.com|192\.0\.2\.10/,'configuration check does not print supplied endpoint/contact values');
      return (out.stdout||'')+(out.stderr||'');
    };
    assert.match(run('push.sh',[],64),/BEADIFY_SSH_TARGET/);
    assert.match(run('push.sh',['my-own-alias'],64),/BEADIFY_ORIGIN_IP/);
    assert.match(run('verify.sh',[],64),/BEADIFY_ORIGIN_IP/);
    assert.match(run('issue-cert.sh',[],64),/LE_EMAIL/);
    assert.match(run('migrate-data.sh',[],1),/用法/);
    run('push.sh',['--check-config','-not-a-host','192.0.2.10'],64);
    run('verify.sh',['--check-config','256.1.1.1'],64);
    run('verify.sh',['--check-config','192.0.02.10'],64);
    run('verify.sh',['--check-config','0.0.0.0'],64);
    run('issue-cert.sh',['--check-config','not-a-contact'],64);
    assert.match(run('push.sh',['--check-config','deploy@origin-example.invalid','192.0.2.10'],0),/未执行部署/);
    assert.match(run('push.sh',['--check-config'],0,{BEADIFY_SSH_TARGET:'private-alias',BEADIFY_ORIGIN_IP:'192.0.2.10'}),/未执行部署/);
    assert.match(run('verify.sh',['--check-config','192.0.2.10'],0),/未执行验收/);
    assert.match(run('verify.sh',['--check-config'],0,{BEADIFY_ORIGIN_IP:'192.0.2.10'}),/未执行验收/);
    assert.match(run('issue-cert.sh',['--check-config','operator@example.com'],0),/未申请证书/);
    assert.match(run('issue-cert.sh',['--check-config'],0,{LE_EMAIL:'operator@example.com'}),/未申请证书/);
  }finally{fs.rmSync(dir,{force:true,recursive:true})}
  console.log('deploy config: all bash syntax, missing/invalid inputs and mocked config-only forms avoid network and writes');
}
