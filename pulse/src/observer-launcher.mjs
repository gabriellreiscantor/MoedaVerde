// Railway mounts persistent volumes as root. Prepare only the known data
// directory, then drop privileges in this same process before loading any
// observer configuration, feed code or backend credentials.
import {chown,lstat} from 'node:fs/promises';

try{
 if(process.getuid?.()===0){
  if(process.env.RAILWAY_RUN_UID!=='0'||process.env.RAILWAY_VOLUME_MOUNT_PATH!=='/app/pulse/data')
   throw Error('ROOT_BOOTSTRAP_NOT_EXPLICIT');
  const info=await lstat('/app/pulse/data');
  if(!info.isDirectory()||info.isSymbolicLink())throw Error('INVALID_VOLUME_DIRECTORY');
  await chown('/app/pulse/data',1000,1000);
  process.setgroups([]);
  process.setgid(1000);
  process.setuid(1000);
 }
 if(process.getuid?.()!==1000||process.getgid?.()!==1000)throw Error('NON_ROOT_IDENTITY_REQUIRED');
}catch{
 console.error('OBSERVER_PRIVILEGE_BOOTSTRAP_FAILED');
 process.exit(1);
}
console.log(JSON.stringify({component:'pulse-observer-launcher',status:'NON_ROOT_READY',uid:1000,gid:1000}));
await import('./observer.mjs');
