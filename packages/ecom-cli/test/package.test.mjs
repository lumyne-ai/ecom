import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync,spawn} from 'node:child_process';
import http from 'node:http';
import {root,pkg} from '../lib/common.mjs';
import {parse} from '../lib/cli.mjs';
import {checkUpdate} from '../lib/maintenance.mjs';
const npm=process.platform==='win32'?'npm.cmd':'npm';
const invoke=(entry,args)=>{
  const target=args[args.indexOf('--target')+1];
  const state=args.includes('--target')?{ECOM_CLI_STATE_DIR:path.join(path.dirname(target),'..','.ecom-test-state')}:{};
  const r=spawnSync(process.execPath,[entry,...args],{encoding:'utf8',env:{...process.env,...state,ECOM_CLI_UPDATE_CHECK:'0'},timeout:30000});
  assert.ok(r.stdout,r.stderr);return {exit:r.status,...JSON.parse(r.stdout)};
};
test('strict parser and discoverable command help refuse invalid writes',()=>{
  for(const argv of [['skill','install','--target'],['skill','install','--target','a','--target','b'],['containers','list','--yes'],['session','get'],['version','--wat']])assert.throws(()=>parse(argv));
  const result=invoke(path.join(root,'bin/ecom-cli.mjs'),['skill','status','--help','--json']);
  assert.equal(result.ok,true);assert.equal(result.options['--target'].type,'string');
});
test('offline and disabled automatic detection retain runtime',async()=>{
  const previous=global.fetch;global.fetch=async()=>{throw Error('offline');};
  try {const r=await checkUpdate();assert.equal(r.code,'REGISTRY_UNAVAILABLE');assert.equal(r.retained,true);}finally{global.fetch=previous;}
  const old=process.env.ECOM_CLI_UPDATE_CHECK;process.env.ECOM_CLI_UPDATE_CHECK='0';
  try{assert.equal((await checkUpdate({automatic:true})).disabled,true);}finally{if(old===undefined)delete process.env.ECOM_CLI_UPDATE_CHECK;else process.env.ECOM_CLI_UPDATE_CHECK=old;}
});
test('actual npm packed install, update repair, isolation, local-edits and doctor', {timeout:120000},()=>{
  const tmp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'ecom-package-test-'));
  const runNpm=(args,cwd=tmp)=>{
    const r=spawnSync(npm,args,{cwd,encoding:'utf8',timeout:60000,shell:process.platform==='win32',env:{...process.env,npm_config_dry_run:'false',npm_config_json:'false'}});
    assert.equal(r.status,0,r.stderr);return r.stdout;
  };
  try {
    const packed=JSON.parse(runNpm(['pack','--json','--pack-destination',tmp],root))[0];
    const tarball=path.join(tmp,packed.filename), bootstrap=path.join(tmp,'bootstrap');
    runNpm(['install','--global','--prefix',bootstrap,'--ignore-scripts','--no-audit','--no-fund',tarball]);
    const shared=path.join(bootstrap,process.platform==='win32'?'':'lib','node_modules',pkg.name);
    const entry=path.join(shared,'bin/ecom-cli.mjs');
    assert.equal(invoke(entry,['version','--json']).version,pkg.version);
    const loginHelp=invoke(entry,['help','--json']);
    assert.ok(loginHelp.commandContracts['shops open-login']);
    assert.equal(Object.hasOwn(loginHelp.commandContracts,'shops submit-login'),false);
    const removedLogin=invoke(entry,['shops','submit-login','--container','fixture','--service','qianniu','--json']);
    assert.equal(removedLogin.error.code,'INVALID_ARGUMENT');
    const a=path.join(tmp,'host-a','ecom-cli'), b=path.join(tmp,'host-b','ecom-cli');
    const args=(verb,target,agent='generic')=>['skill',verb,'--agent',agent,'--target',target,'--json'];
    assert.equal(invoke(entry,args('install',a)).current,true);
    const installed=invoke(entry,args('install',b,'custom-agent'));assert.equal(installed.current,true);
    assert.equal(invoke(entry,args('install',a)).changed,false); // same-version verified no-op
    assert.equal(installed.entry,entry);
    assert.equal(invoke(entry,args('status',a)).entry,entry);
    for(const dir of [a,b])assert.equal(fs.existsSync(path.join(dir,'.runtime')),false);
    const sourceSkill=path.join(shared,'skills/ecom-cli/SKILL.md');
    const original=fs.readFileSync(sourceSkill);
    fs.appendFileSync(sourceSkill,'\nUpdated Skill\n');
    const stale=invoke(entry,args('status',a));assert.equal(stale.current,false);assert.equal(stale.edited,false);
    const refreshed=invoke(entry,args('update',a));assert.equal(refreshed.changed,true);assert.equal(refreshed.current,true);
    assert.deepEqual(fs.readFileSync(path.join(b,'SKILL.md')),original);
    assert.equal(invoke(entry,args('status',b,'custom-agent')).current,false);
    assert.ok(fs.statSync(refreshed.backup).isDirectory());
    fs.writeFileSync(sourceSkill,original);
    assert.equal(invoke(entry,args('update',a)).current,true);
    assert.equal(invoke(entry,args('update',b,'custom-agent')).current,true);
    fs.unlinkSync(path.join(a,'SKILL.md'));
    assert.equal(invoke(entry,args('update',a)).error.code,'LOCAL_EDITS'); // deletion is an edit
    fs.copyFileSync(path.join(root,'skills/ecom-cli/SKILL.md'),path.join(a,'SKILL.md'));
    // A stale managed version with intact files is repaired with recovery backup.
    const receipt=path.join(a,'.ecom-receipt.json'), meta=JSON.parse(fs.readFileSync(receipt));
    meta.version='0.0.0';fs.writeFileSync(receipt,JSON.stringify(meta));
    const repaired=invoke(entry,args('update',a));assert.equal(repaired.current,true);assert.ok(fs.statSync(repaired.backup).isDirectory());
    assert.notEqual(path.dirname(repaired.backup),path.dirname(a));
    const legacy=a+'.ecom-backup-fixture';fs.cpSync(repaired.backup,legacy,{recursive:true});
    const legacyMeta=JSON.parse(fs.readFileSync(receipt));legacyMeta.backup=legacy;fs.writeFileSync(receipt,JSON.stringify(legacyMeta));
    assert.equal(invoke(entry,args('status',a)).recovery.required,true);
    const migrated=invoke(entry,args('update',a));assert.equal(migrated.recovery.required,false);assert.equal(fs.existsSync(legacy),false);assert.equal(migrated.migratedBackups[0].from,legacy);assert.ok(fs.existsSync(migrated.migratedBackups[0].to));
    meta.version='0.0.0';fs.writeFileSync(receipt,JSON.stringify(meta));fs.writeFileSync(a+'.ecom-lock','lock');
    assert.equal(invoke(entry,args('update',a)).error.code,'TARGET_LOCKED');
    fs.unlinkSync(a+'.ecom-lock');assert.equal(invoke(entry,args('update',a)).current,true);
    fs.appendFileSync(path.join(a,'agents/openai.yaml'),'\n# customized UI metadata\n');
    assert.equal(invoke(entry,args('update',a)).error.code,'LOCAL_EDITS');
    assert.match(fs.readFileSync(path.join(a,'agents/openai.yaml'),'utf8'),/customized/);
    const unmanaged=path.join(tmp,'unmanaged');fs.mkdirSync(unmanaged);fs.writeFileSync(path.join(unmanaged,'notes'),'user data');
    assert.equal(invoke(entry,args('install',unmanaged)).error.code,'UNMANAGED_TARGET');
    fs.writeFileSync(b+'.ecom-lock','lock');assert.equal(invoke(entry,args('update',b,'custom-agent')).current,true); // current no-op bypasses lock without mutation
    fs.unlinkSync(b+'.ecom-lock');
    fs.rmSync(a,{recursive:true});
    const survivor=installed.entry;
    assert.equal(invoke(survivor,['version','--json']).version,pkg.version);
    const operations=invoke(survivor,['sycm','operations','--json']);
    assert.equal(operations.count,loginHelp.businessIntegration.registeredReads);
    assert.ok(operations.operations.some(({id,path})=>id==='dmp.competitor-audience'&&path==='/api/dmp/insight/tag/chart'));
    assert.equal(invoke(survivor,['dmp','competitor-report','--help','--json']).options['--audience-days'].default,30);
    assert.equal(invoke(survivor,['sycm','schema','--operation','shop.trade-summary','--json']).operation.path,'/bda/tradinganaly/overview/get_summary.json');
    assert.equal(invoke(survivor,args('status',b,'custom-agent')).current,true);
    const workbookCheck=spawnSync(process.execPath,['--input-type=module','-e',`
      import ExcelJS from '@excel.js/exceljs';
      const book = new ExcelJS.Workbook();
      book.addWorksheet('Fixture').addRow(['value']);
      const copy = new ExcelJS.Workbook();
      await copy.xlsx.load(await book.xlsx.writeBuffer());
      if (copy.worksheets[0].getCell('A1').text !== 'value') process.exitCode = 1;
    `],{cwd:shared,encoding:'utf8'});
    assert.equal(workbookCheck.status,0,workbookCheck.stderr);
    const doctor=invoke(survivor,['doctor','--json']);assert.ok(doctor.node);assert.equal(doctor.debuggingRequired,false);
    assert.equal(doctor.loginTransport,'native-session');
    assert.equal(fs.existsSync(path.join(shared,'node_modules/agent-desktop')),false);
    // Ensure no symlink or shared hardlink exists in the installed Skill.
    const visit=dir=>{for(const name of fs.readdirSync(dir)){const f=path.join(dir,name),st=fs.lstatSync(f);assert.equal(st.isSymbolicLink(),false);if(st.isDirectory())visit(f);else assert.equal(st.nlink,1);}};visit(b);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('pre-versioned release runs real npm version hooks and validates synchronized Skill metadata',{timeout:60000},()=>{
  const tmp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'ecom-preversioned-release-'));
  try {
    for(const name of ['package.json','capabilities.json','bin','lib','scripts','skills','README.md','INSTALL.md','UPDATE.md','LICENSE'])fs.cpSync(path.join(root,name),path.join(tmp,name),{recursive:true});
    const file=path.join(tmp,'skills/ecom-cli/package.json'),stale=JSON.parse(fs.readFileSync(file));
    stale.version='0.0.0-stale';fs.writeFileSync(file,JSON.stringify(stale));
    const release=JSON.parse(fs.readFileSync(path.join(root,'.release-it.json')));
    const args=['version',pkg.version,'--no-git-tag-version','--workspaces=false',...(release.npm?.allowSameVersion?['--allow-same-version']:[])];
    const result=spawnSync(npm,args,{cwd:tmp,encoding:'utf8',timeout:30000,shell:process.platform==='win32',env:{...process.env,npm_config_ignore_scripts:'false',npm_config_dry_run:'false'}});
    assert.equal(result.status,0,result.stderr);
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp,'package.json'))).version,pkg.version);
    assert.equal(JSON.parse(fs.readFileSync(file)).version,pkg.version);
    const validation=spawnSync(process.execPath,['scripts/validate.mjs'],{cwd:tmp,encoding:'utf8'});
    assert.equal(validation.status,0,validation.stderr);
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('npm prepack rejects mismatched published capability and Skill versions',{timeout:60000},()=>{
  const tmp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'ecom-version-drift-'));
  try {
    const candidate=path.join(tmp,'source');fs.mkdirSync(candidate);
    for(const name of ['package.json','capabilities.json','bin','lib','scripts','skills','README.md','INSTALL.md','UPDATE.md','LICENSE'])fs.cpSync(path.join(root,name),path.join(candidate,name),{recursive:true});
    for(const relative of ['capabilities.json','skills/ecom-cli/package.json']) {
      const file=path.join(candidate,relative),original=fs.readFileSync(file),value=JSON.parse(original);
      value.version='0.0.0-drift';fs.writeFileSync(file,JSON.stringify(value));
      const packed=spawnSync(npm,['pack','--json','--pack-destination',tmp],{cwd:candidate,encoding:'utf8',timeout:30000,shell:process.platform==='win32',env:{...process.env,npm_config_ignore_scripts:'false',npm_config_dry_run:'false'}});
      assert.notEqual(packed.status,0,'Version drift must fail the real packaging entry');
      assert.equal(fs.readdirSync(tmp).some(name=>name.endsWith('.tgz')),false);
      fs.writeFileSync(file,original);
    }
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
});
test('published Lumyne updater activates the candidate runtime and Skill and preserves recovery',{timeout:120000},async()=>{
  const tmp=fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()),'ecom-update-test-'));
  const [major,minor,patch]=pkg.version.split('.').map(Number);
  const candidateVersion=`${major}.${minor}.${patch+1}`;
  let server;
  try {
    const candidate=path.join(tmp,'source');fs.mkdirSync(candidate);
    for(const name of ['package.json','capabilities.json','bin','lib','scripts','skills','README.md','INSTALL.md','UPDATE.md','LICENSE'])fs.cpSync(path.join(root,name),path.join(candidate,name),{recursive:true});
    for(const rel of ['package.json','capabilities.json','skills/ecom-cli/package.json']) {
      const f=path.join(candidate,rel),value=JSON.parse(fs.readFileSync(f));value.version=candidateVersion;fs.writeFileSync(f,JSON.stringify(value));
    }
    const packed=spawnSync(npm,['pack','--json','--pack-destination',tmp],{cwd:candidate,encoding:'utf8',shell:process.platform==='win32'});assert.equal(packed.status,0,packed.stderr);
    const tar=fs.readFileSync(path.join(tmp,JSON.parse(packed.stdout)[0].filename));
    server=http.createServer((req,res)=>{
      if(req.url==='/candidate.tgz'){res.end(tar);return;}
      const port=server.address().port;
      res.setHeader('content-type','application/json');res.end(JSON.stringify({name:pkg.name,'dist-tags':{latest:candidateVersion},versions:{[candidateVersion]:{name:pkg.name,version:candidateVersion,dependencies:pkg.dependencies,dist:{tarball:'http://127.0.0.1:'+port+'/candidate.tgz'}}}}));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const registry='http://127.0.0.1:'+server.address().port;
    const npmrc=path.join(tmp,'test.npmrc');
    fs.writeFileSync(npmrc,'@lumyne:registry='+registry+'\n',{flag:'wx'});
    const archivedVersion='0.4.0', bootstrap=path.join(tmp,'published');
    const acquired=spawnSync(npm,['install','--prefix',bootstrap,'--ignore-scripts','--no-audit','--no-fund',pkg.name+'@'+archivedVersion],{
      cwd:tmp,encoding:'utf8',timeout:60000,shell:process.platform==='win32',
    });
    assert.equal(acquired.status,0,acquired.stderr);
    const target=path.join(tmp,'skills/ecom-cli'), entry=path.join(bootstrap,'node_modules',...pkg.name.split('/'),'bin/ecom-cli.mjs'),args=['--agent','fixture-host','--target',target,'--json'];
    assert.equal(invoke(entry,['version','--json']).version,archivedVersion);
    assert.equal(invoke(entry,['skill','install',...args]).current,true);
    const call=(env={})=>new Promise(resolve=>{
      const child=spawn(process.execPath,[path.join(target,'.runtime/bin/ecom-cli.mjs'),'update','install',...args,'--yes','--version',candidateVersion],{env:{...process.env,ECOM_CLI_STATE_DIR:path.join(tmp,'state'),npm_config_userconfig:npmrc,...env}});
      let output='';child.stdout.on('data',s=>output+=s);child.stderr.resume();child.on('close',code=>resolve({code,...JSON.parse(output)}));
    });
    const result=await call();assert.equal(result.ok,true,JSON.stringify(result));assert.equal(result.version,candidateVersion);assert.ok(result.backup);assert.ok(result.journal);
    assert.equal(invoke(result.entry,['version','--json']).version,candidateVersion);
    assert.equal(invoke(result.entry,['skill','status',...args]).current,true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(result.backup,'.runtime/package.json'))).version,archivedVersion);

    // Upgrade one shared npm prefix and verify only the requesting host is refreshed.
    const prefix=path.join(tmp,'global');
    const live=path.join(prefix,process.platform==='win32'?'':'lib','node_modules',pkg.name,'bin/ecom-cli.mjs');
    const pack=spawnSync(npm,['pack','--json','--pack-destination',tmp],{cwd:root,encoding:'utf8',shell:process.platform==='win32'});
    assert.equal(pack.status,0,pack.stderr);
    const start=spawnSync(npm,['install','--global','--prefix',prefix,'--ignore-scripts','--no-audit','--no-fund',path.join(tmp,JSON.parse(pack.stdout)[0].filename)],{cwd:tmp,encoding:'utf8',shell:process.platform==='win32'});
    assert.equal(start.status,0,start.stderr);
    const host=name=>['--agent',name,'--target',path.join(tmp,name,'ecom-cli'),'--json'];
    for(const name of ['first','second'])assert.equal(invoke(live,['skill','install',...host(name)]).entry,live);
    const receipt=path.join(host('second')[3],'.ecom-receipt.json');
    const previous=fs.readFileSync(receipt);
    assert.equal(invoke(live,['update','install',...host('first'),'--yes','--version','0.0.1']).error.code,'INVALID_ARGUMENT');
    const upgraded=await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,[live,'update','install',...host('first'),'--yes','--version',candidateVersion],{cwd:tmp,env:{...process.env,ECOM_CLI_STATE_DIR:path.join(tmp,'state'),npm_config_userconfig:npmrc,npm_config_prefix:prefix}});
      let output='';child.stdout.on('data',s=>output+=s);child.stderr.resume();
      child.on('close',code=>code?reject(Error(output)):resolve(JSON.parse(output)));
    });
    assert.equal(upgraded.version,candidateVersion);assert.equal(upgraded.current,true);
    const journal=JSON.parse(fs.readFileSync(upgraded.journal));
    assert.equal(JSON.parse(fs.readFileSync(path.join(journal.packageBackup,'package.json'))).version,pkg.version);
    assert.deepEqual(fs.readFileSync(receipt),previous);
    const second=invoke(live,['skill','status',...host('second')]);
    assert.equal(second.entry,live);assert.equal(second.version,candidateVersion);
    assert.equal(second.current,false);assert.equal(second.edited,false);
    assert.equal(invoke(live,['skill','update',...host('second')]).current,true);
  }finally{if(server)await new Promise(resolve=>server.close(resolve));fs.rmSync(tmp,{recursive:true,force:true});}
});
