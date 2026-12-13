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
const runtimeNames=['package.json','capabilities.json','bin','lib','scripts','skills','README.md','INSTALL.md','UPDATE.md','LICENSE'];
function workbookModules(base) {
  const modules = new Map([[base,'']]);
  const files = new Map();
  function collect(owner, name) {
    let lookup = owner;
    let source;
    for (;;) {
      const candidate = path.join(lookup,'node_modules',name);
      if (exists(path.join(candidate,'package.json'))) {
        source = candidate;
        break;
      }
      const parent = path.dirname(lookup);
      if (parent === lookup) throw fail('WORKBOOK_DEPENDENCY_UNAVAILABLE','Missing workbook dependency: '+name);
      lookup = parent;
    }
    if (modules.has(source)) return;
    const destination = path.join(modules.get(lookup) ?? '', 'node_modules', name);
    if (fs.lstatSync(source).isSymbolicLink()) throw fail('UNSAFE_PATH','Workbook packages must be physical directories');
    modules.set(source,destination);
    for (const entry of fs.readdirSync(source)) {
      if (entry === 'node_modules') continue;
      const input = path.join(source,entry);
      const output = path.join(destination,entry);
      const info = fs.lstatSync(input);
      if (info.isDirectory()) {
        for (const [file,hash] of Object.entries(tree(input))) {
          files.set(path.join(output,file),{source:path.join(input,file),hash});
        }
      } else if (info.isFile() && info.nlink === 1) {
        files.set(output,{source:input,hash:crypto.createHash('sha256').update(fs.readFileSync(input)).digest('hex')});
      } else {
        throw fail('UNSAFE_PATH','Workbook dependencies must contain ordinary files');
      }
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(source,'package.json'),'utf8'));
    for (const child of Object.keys(manifest.dependencies ?? {})) collect(source,child);
  }
  for (const name of ['@excel.js/exceljs','yauzl']) if (pkg.dependencies?.[name]) collect(base,name);
  return files;
}

function runtimeFiles(base, workbook) {
  const files={};
  for(const name of runtimeNames) {
    const item=path.join(base,name);
    const info=fs.lstatSync(item);
    if(info.isDirectory())Object.assign(files,tree(item,name+'/'));
    else if(info.isFile()&&info.nlink===1)files[name]=crypto.createHash('sha256').update(fs.readFileSync(item)).digest('hex');
    else throw fail('UNSAFE_PATH','Shared links and special files are not supported');
  }
  for (const [name,{hash}] of workbook) files[name.split(path.sep).join('/')] = hash;
  return files;
}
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
  const ownTarget=path.basename(root)==='.runtime'&&path.dirname(root)===target;
  if(!ownTarget&&(target===root || root.startsWith(target+path.sep) || target.startsWith(root+path.sep))) throw fail('TARGET_CONFLICT','Skill target must be independent of the package source');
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
  const canonicalCurrent=managed && Object.entries(canonical).every(([name,hash])=>files[name]===hash) && Object.keys(files).filter(n=>!n.startsWith('.runtime/')).length===Object.keys(canonical).length;
  let dependencyError;
  let workbook = new Map();
  try { workbook=workbookModules(base); }
  catch(e) { if(e.code!=='WORKBOOK_DEPENDENCY_UNAVAILABLE')throw e;dependencyError ??= e.code; }
  const canonicalRuntime=runtimeFiles(base,workbook);
  const runtimeCurrent=managed&&!dependencyError&&Object.entries(canonicalRuntime).every(([name,hash])=>files['.runtime/'+name]===hash)&&Object.keys(files).filter(n=>n.startsWith('.runtime/')).length===Object.keys(canonicalRuntime).length;
  let runtimeVersion;try{runtimeVersion=JSON.parse(fs.readFileSync(path.join(target,'.runtime/package.json'),'utf8')).version;}catch{}
  const current=!!(managed&&!edited&&canonicalCurrent&&runtimeCurrent&&runtimeVersion===identity.version&&receipt.version===identity.version);
  const layoutRecovery=managed&&legacyBackup(target,receipt.backup);
  return {...identity,target,installed,managed,current,edited:!!edited,adapter:'generic',agent:options.agent,entry:path.join(target,'.runtime/bin/ecom-cli.mjs'),verification:{verified:current,algorithm:'sha256',...(dependencyError?{dependencyError}:{})},recovery:{required:installed&&(!current||layoutRecovery),action:edited?'Preserve local edits; reconcile them before update':predecessor?'Run skill migrate --from-package '+legacyPackage+' for this exact target':dependencyError?'Restore the runtime dependencies in the source npm installation before updating this target':layoutRecovery?'Run skill update using this new entry to relocate legacy backups outside host discovery':'Run skill update for this exact target'},hostDiscovery:{authority:'host',verified:false},migration:{available:!!predecessor,fromPackage:predecessor?legacyPackage:null,toPackage:pkg.name,explicitCommand:'skill migrate --from-package '+legacyPackage},...(recognized?{installedVersion:receipt.version,installedPackage:receipt.package,backup:receipt.backup??null,migratedBackups:receipt.migratedBackups??[]}:{})};
}
export function installSkill(options,base=root) {
  const before=status(options,base), target=before.target;
  const migrating=options['from-package']===legacyPackage&&pkg.name==='@lumyne/ecom-cli';
  if(options['from-package']&&!migrating)throw fail('INVALID_ARGUMENT','Only the declared predecessor package can be migrated');
  if(migrating&&!before.installed)throw fail('MIGRATION_SOURCE_NOT_FOUND','The selected target has no predecessor installation');
  if(before.current&&!before.recovery.required) return {...before,changed:false};
  if(before.installed&&!before.managed&&!(migrating&&before.migration.available)) throw fail('UNMANAGED_TARGET','Existing Skill is user-owned; choose a fresh destination');
  if(before.edited) throw fail('LOCAL_EDITS','Managed Skill has local edits; preserve and reconcile them before update');
  const workbook=workbookModules(base);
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
    const runtime=path.join(staging,'.runtime');fs.mkdirSync(runtime);
    for(const name of runtimeNames) {
      fs.cpSync(path.join(base,name),path.join(runtime,name),{recursive:true,errorOnExist:true,force:false});
    }
    for (const [name,{source}] of workbook) {
      const destination=path.join(runtime,name);
      fs.mkdirSync(path.dirname(destination),{recursive:true});
      fs.copyFileSync(source,destination,fs.constants.COPYFILE_EXCL);
    }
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
  if(selected===pkg.version) return installSkill(options);
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'ecom-cli-candidate-'));
  const operationId=crypto.randomUUID();
  const journal=options.target+'.ecom-update-'+operationId+'.json';
  fs.mkdirSync(path.dirname(journal),{recursive:true});
  writeNew(journal,{operationId,target:before.target,previousVersion:pkg.version,candidateVersion:selected,stage:'acquisition',candidate:directory});
  const npm=process.platform==='win32'?'npm.cmd':'npm';
  const acquired=spawnSync(npm,['install','--prefix',directory,'--ignore-scripts','--no-audit','--no-fund',pkg.name+'@'+selected],{encoding:'utf8',timeout:120000,shell:process.platform==='win32',env:{...process.env,npm_config_dry_run:'false',npm_config_json:'false'}});
  if(acquired.status!==0) throw fail('PACKAGE_ACQUISITION_FAILED','Candidate installation failed; existing runtime and Skill retained',{operationId,recovery:{journal,stage:'acquisition',action:'Inspect candidate and operation record before retrying'}});
  const candidate=path.join(directory,'node_modules',...pkg.name.split('/'));
  if(source(candidate).version!==selected) throw fail('VERSION_MISMATCH','Acquired candidate version differs from requested version',{operationId,recovery:{journal}});
  // The acquired version owns its installer semantics; historical callers may
  // require one new-entry skill update to reconcile their legacy backup layout.
  const handoff=spawnSync(process.execPath,[path.join(candidate,'bin/ecom-cli.mjs'),'skill','update','--agent',options.agent,'--target',before.target,'--json'],{encoding:'utf8',timeout:30000});
  let result;try{result=JSON.parse(handoff.stdout);}catch{}
  if(handoff.status!==0||!result?.ok)throw fail('CANDIDATE_ACTIVATION_FAILED','New-version installer failed; inspect target status and recorded candidate',{operationId,recovery:{journal,stage:'activation',candidate,backup:result?.error?.recovery?.backup,action:'Use the recorded candidate entry to inspect status and reconcile the exact target'}});
  return {...result,operationId,journal,selectedVersion:selected,bootstrapRetained:true,activation:'Use the entry in this receipt; the selected Skill contains its own CLI runtime'};
}
