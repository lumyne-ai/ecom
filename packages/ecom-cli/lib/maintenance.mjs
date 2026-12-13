import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {root,pkg,fail,exists,tree,writeNew} from './common.mjs';
const receiptName='.ecom-receipt.json';
const legacyPackage='@petercjl/ecom-cli';
const ownsReceipt=(receipt,target,agent)=>receipt?.target===target&&receipt?.agent===agent;
const isPredecessor=receipt=>pkg.name==='@lumyne/ecom-cli'&&receipt?.package===legacyPackage;
function legacyBackup(target,backup) {
  return typeof backup==='string'&&path.dirname(backup)===path.dirname(target)&&path.basename(backup).startsWith(path.basename(target)+'.ecom-backup-')&&exists(backup);
}
function recoveryDirectory(target) {
  const state=process.env.ECOM_CLI_STATE_DIR??path.join(os.homedir(),'.ecom-cli');
  if(!path.isAbsolute(state))throw fail('INVALID_ARGUMENT','ECOM_CLI_STATE_DIR must be absolute');
  const directory=path.join(state,'recovery');
  if(directory===target||directory.startsWith(target+path.sep)||directory.startsWith(path.dirname(target)+path.sep))throw fail('TARGET_CONFLICT','Recovery directory must be outside the host Skill discovery directory');
  for(let p=directory;p!==path.dirname(p);p=path.dirname(p)) {
    if(exists(p)&&fs.lstatSync(p).isSymbolicLink()&&!(process.platform==='darwin'&&['/var','/tmp'].includes(p)&&fs.lstatSync(p).uid===0))throw fail('UNSAFE_PATH','Recovery path must use physical directories');
  }
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  return directory;
}
export const source=(base=root)=>({ok:true,name:'ecom-cli',package:pkg.name,version:JSON.parse(fs.readFileSync(path.join(base,'package.json'),'utf8')).version,path:path.join(base,'skills/ecom-cli'),provenance:{ownership:'npm-package',registryContentVerified:false}});
export function targetOf(options) {
  if(!options.agent || !/^[a-z][a-z0-9-]{0,63}$/.test(options.agent)) throw fail('INVALID_ARGUMENT','Supply a valid --agent name; unnamed hosts use the generic adapter');
  if(!options.target || !path.isAbsolute(options.target)) throw fail('TARGET_REQUIRED','Current Agent must resolve and supply an absolute --target Skill directory');
  const target=path.resolve(options.target);
  for(let p=target;p!==path.dirname(p);p=path.dirname(p)) if(exists(p)&&fs.lstatSync(p).isSymbolicLink()) {
    const systemAlias=process.platform==='darwin'&&['/var','/tmp'].includes(p)&&fs.lstatSync(p).uid===0;
    if(!systemAlias)throw fail('UNSAFE_PATH','Skill destination must use physical directories');
  }
  if(target===root || root.startsWith(target+path.sep) || target.startsWith(root+path.sep)) throw fail('TARGET_CONFLICT','Skill target must be independent of the package source');
  return target;
}
export function status(options,base=root) {
  const target=targetOf(options), meta=path.join(target,receiptName), installed=exists(target);
  let receipt;try{if(exists(meta)&&fs.lstatSync(meta).isFile()) receipt=JSON.parse(fs.readFileSync(meta,'utf8'));}catch{}
  const owned=ownsReceipt(receipt,target,options.agent);
  const managed=owned&&receipt?.package===pkg.name, predecessor=owned&&isPredecessor(receipt);
  const recognized=managed||predecessor;
  const files=installed?tree(target):{}, old=recognized?receipt.files:{}, edited=recognized && JSON.stringify(files)!==JSON.stringify(old);
  const identity=source(base), canonical=tree(identity.path);
  const legacyRuntime=exists(path.join(target,'.runtime'));
  const current=!!(managed&&!edited&&!legacyRuntime&&receipt.version===identity.version&&
    JSON.stringify(files)===JSON.stringify(canonical));
  const layoutRecovery=managed&&legacyBackup(target,receipt.backup);
  return {...identity,target,installed,managed,current,edited:!!edited,adapter:'generic',agent:options.agent,entry:path.join(base,'bin/ecom-cli.mjs'),runtimeScope:'global',skillScope:'agent',legacyRuntime,verification:{verified:current,algorithm:'sha256'},recovery:{required:installed&&(!current||layoutRecovery),action:edited?'Preserve local edits; reconcile them before update':predecessor?'Run skill migrate --from-package '+legacyPackage+' for this exact target':layoutRecovery?'Run skill update using this new entry to relocate legacy backups outside host discovery':'Run skill update for this exact target'},hostDiscovery:{authority:'host',verified:false},migration:{available:!!predecessor,fromPackage:predecessor?legacyPackage:null,toPackage:pkg.name,explicitCommand:'skill migrate --from-package '+legacyPackage},...(recognized?{installedVersion:receipt.version,installedPackage:receipt.package,backup:receipt.backup??null,migratedBackups:receipt.migratedBackups??[]}:{})};
}
export function installSkill(options,base=root) {
  const before=status(options,base), target=before.target;
  const migrating=options['from-package']===legacyPackage&&pkg.name==='@lumyne/ecom-cli';
  if(options['from-package']&&!migrating)throw fail('INVALID_ARGUMENT','Only the declared predecessor package can be migrated');
  if(migrating&&!before.installed)throw fail('MIGRATION_SOURCE_NOT_FOUND','The selected target has no predecessor installation');
  if(before.current&&!before.recovery.required) return {...before,changed:false};
  if(before.installed&&!before.managed&&!(migrating&&before.migration.available)) throw fail('UNMANAGED_TARGET','Existing Skill is user-owned; choose a fresh destination');
  if(before.edited) throw fail('LOCAL_EDITS','Managed Skill has local edits; preserve and reconcile them before update');
  const parent=path.dirname(target);fs.mkdirSync(parent,{recursive:true});
  const recovery=recoveryDirectory(target);
  const lock=target+'.ecom-lock';let fd;
  try {fd=fs.openSync(lock,'wx',0o600);}catch{throw fail('TARGET_LOCKED','Another maintenance operation holds the target lock');}
  const operationId=crypto.randomUUID(), staging=path.join(parent,'.'+path.basename(target)+'.ecom-stage-'+operationId);
  const backup=before.installed?path.join(recovery,operationId):null;
  const migratedBackups=[];
  let activated=false;
  try {
    fs.cpSync(source(base).path,staging,{recursive:true,errorOnExist:true,force:false});
    const manifest=source(base);
    // Recheck edits after staging, before replacement.
    const again=status(options,base);
    if(again.edited || again.installed!==before.installed || again.managed!==before.managed || again.installedPackage!==before.installedPackage) throw fail('TARGET_CHANGED','Skill changed during preparation');
    let legacy=before.backup;
    while(legacyBackup(target,legacy)) {
      const info=fs.lstatSync(legacy);
      if(!info.isDirectory()||info.isSymbolicLink())throw fail('UNSAFE_PATH','Legacy backup must be a physical directory');
      const record=JSON.parse(fs.readFileSync(path.join(legacy,receiptName),'utf8'));
      if((record.package!==pkg.name&&!(migrating&&record.package===legacyPackage))||record.target!==target||record.agent!==options.agent)throw fail('UNMANAGED_TARGET','Legacy backup ownership does not match selected target');
      const destination=path.join(recovery,'legacy-'+crypto.randomUUID());
      fs.renameSync(legacy,destination);
      migratedBackups.push({from:legacy,to:destination,version:record.version});
      legacy=record.backup;
    }
    writeNew(path.join(staging,receiptName),{schemaVersion:1,package:pkg.name,name:'ecom-cli',version:manifest.version,target,agent:options.agent,operationId,backup,migratedBackups,...(before.migration.available?{migratedFrom:{package:before.installedPackage,version:before.installedVersion}}:{}),files:tree(staging)});
    if(backup) fs.renameSync(target,backup);
    try {fs.renameSync(staging,target);activated=true;}catch(e){if(backup&&!exists(target))fs.renameSync(backup,target);throw e;}
    const result=status(options,base);
    if(!result.current) throw fail('VERIFY_FAILED','Installation integrity verification failed');
    return {...result,changed:true,...(before.migration.available?{migratedFrom:{package:before.installedPackage,version:before.installedVersion}}:{}),operationId,backup,completion:{cli:true,skill:true,hostDiscovery:false},remainingActions:['Load installed SKILL.md through the current Agent discovery mechanism']};
  } catch(e) {
    if(!activated)for(const moved of migratedBackups.toReversed())if(!exists(moved.from)&&exists(moved.to)){try{fs.renameSync(moved.to,moved.from);}catch{/* Preserve both recorded identities for manual recovery. */}}
    if(!activated&&exists(staging)) fs.rmSync(staging,{recursive:true});
    throw fail(e.code||'INSTALL_FAILED',e.code?e.message:'Skill activation failed; the previous installation is preserved',{operationId,recovery:{backup,target,activated,migratedBackups,action:'Inspect skill status before retrying'}});
  } finally {fs.closeSync(fd);fs.unlinkSync(lock);}
}
const cacheRoot=()=>path.join(os.homedir(),'.cache','ecom-cli');
export function newerStableVersion(candidate,current) {
  const a=candidate.split('.').map(Number),b=current.split('-')[0].split('.').map(Number);
  for(let i=0;i<3;i++){if(a[i]!==b[i])return a[i]>b[i];}
  return current.includes('-');
}
export async function checkUpdate({automatic=false}={}) {
  if(automatic&&process.env.ECOM_CLI_UPDATE_CHECK==='0') return {ok:true,disabled:true};
  const cache=path.join(cacheRoot(),'update.json');
  let old;try {old=JSON.parse(fs.readFileSync(cache,'utf8'));}catch{}
  if(automatic&&old?.package===pkg.name&&old?.version===pkg.version&&Date.now()-old.checkedAt<86400000) return {...old,cached:true};
  let result;
  try {
    const response=await fetch('https://registry.npmjs.org/'+pkg.name.replace('/', '%2f')+'/latest',{signal:AbortSignal.timeout(1500)});
    if(!response.ok) throw Error('registry');
    const data=await response.json();if(data.name!==pkg.name||!/^\d+\.\d+\.\d+$/.test(data.version))throw Error('shape');
    result={ok:true,package:pkg.name,version:pkg.version,latest:data.version,available:newerStableVersion(data.version,pkg.version),checkedAt:Date.now(),channel:'latest'};
  }catch{result={ok:false,package:pkg.name,code:'REGISTRY_UNAVAILABLE',version:pkg.version,checkedAt:Date.now(),retained:true};}
  if(automatic) {
    try {fs.mkdirSync(cacheRoot(),{recursive:true,mode:0o700});if(!exists(cache))writeNew(cache,result);else {const archive=cache+'.previous-'+crypto.randomUUID();fs.renameSync(cache,archive);writeNew(cache,result);}}catch{/* Detection must not block read-only work. */}
  }
  return result;
}
export async function updateInstall(options) {
  const before=status(options);
  if(before.installed&&(!before.managed||before.edited)) throw fail('LOCAL_EDITS','Resolve target ownership and edits before updating');
  if(!options.yes) throw fail('CONFIRMATION_REQUIRED','Explicit update authorization requires --yes');
  const selected=options.version??(await checkUpdate()).latest;
  if(!/^\d+\.\d+\.\d+$/.test(selected??'')) throw fail('REGISTRY_UNAVAILABLE','Cannot resolve a stable version; installed components retained');
  if(selected===pkg.version||(!options.version&&!newerStableVersion(selected,pkg.version))) return installSkill(options);
  if(!newerStableVersion(selected,pkg.version))throw fail('INVALID_ARGUMENT','A shared CLI downgrade requires separate npm maintenance');
  const npm=process.platform==='win32'?'npm.cmd':'npm';
  const runNpm=args=>spawnSync(npm,args,{cwd:os.tmpdir(),encoding:'utf8',timeout:120000,
    shell:process.platform==='win32',env:{...process.env,npm_config_dry_run:'false',npm_config_json:'false'}});
  const location=runNpm(['root','--global']);
  const globalRoot=location.stdout?.trim();
  if(location.status!==0||!globalRoot||!path.isAbsolute(globalRoot)||
     !exists(globalRoot)||path.resolve(fs.realpathSync(globalRoot),pkg.name)!==root)
    throw fail('GLOBAL_ENTRY_REQUIRED','Use the shared entry from the active npm global prefix');
  const directory=recoveryDirectory(before.target);
  if(directory.startsWith(root+path.sep))throw fail('TARGET_CONFLICT','Recovery must be outside the shared CLI');
  const operationId=crypto.randomUUID();
  const journal=path.join(directory,'update-'+operationId+'.json');
  const lock=path.join(path.dirname(root),'.ecom-cli-update.lock');
  let fd;
  try {fd=fs.openSync(lock,'wx',0o600);}catch{throw fail('TARGET_LOCKED','Cannot lock the shared npm installation');}
  try {
    if(source().version!==pkg.version)throw fail('TARGET_CHANGED','Shared version changed. Retry from the current CLI');
    const packageBackup=path.join(directory,'cli-'+operationId);
    fs.cpSync(root,packageBackup,{recursive:true,force:false,errorOnExist:true,verbatimSymlinks:true});
    if(source(packageBackup).version!==pkg.version)throw fail('VERIFY_FAILED','Shared package backup version mismatch');
    writeNew(journal,{operationId,packageBackup,target:before.target,agent:options.agent,previousVersion:pkg.version,candidateVersion:selected,entry:before.entry});
    const acquired=runNpm(['install','--global','--ignore-scripts','--no-audit','--no-fund',pkg.name+'@'+selected]);
    const recovery={journal,packageBackup,entry:before.entry,action:'Verify global version and target status before retrying'};
    if(acquired.status!==0)throw fail('PACKAGE_ACQUISITION_FAILED','Global npm install failed. Check the installed version',{operationId,recovery});
    const manifest=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
    if(manifest.name!==pkg.name||manifest.version!==selected)throw fail('VERSION_MISMATCH','Check shared package identity',{operationId,recovery});
    const handoff=spawnSync(process.execPath,[before.entry,'skill','update','--agent',options.agent,'--target',before.target,'--json'],{encoding:'utf8',timeout:30000});
    let result;try{result=JSON.parse(handoff.stdout);}catch{}
    if(handoff.status!==0||!result?.current||result.version!==selected||result.entry!==before.entry||result.target!==before.target)
      throw fail('CANDIDATE_ACTIVATION_FAILED','Shared CLI updated. Reconcile the selected Skill using skill update',{operationId,recovery:{...recovery,stage:'skill',cause:result?.error?.code}});
    return {...result,operationId,journal,selectedVersion:selected,previousVersion:pkg.version};
  } finally {fs.closeSync(fd);fs.unlinkSync(lock);}
}
