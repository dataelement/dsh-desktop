import { opendir } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

/** Check the same optional Office font cache used by LibreOffice Kit before
 * document work starts. macOS owns the authorization prompt and decision.
 * Platform, home and filesystem dependencies are host-selected, never RPC input.
 */
export async function prepareOfficeFontAccess(options={}) {
  const {platform=process.platform,timeoutMs=10000}=options;
  if(platform!=='darwin')return {status:'not-required'};
  if(!Number.isInteger(timeoutMs)||timeoutMs<1)throw new Error('字体访问检查预算无效');
  let timer;
  try {return await Promise.race([checkOfficeFontAccess(options),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Office字体目录访问超时；可选择明确的可用字体目录后重试')),timeoutMs);})]);}
  finally {clearTimeout(timer);}
}
async function checkOfficeFontAccess({platform=process.platform,home=homedir(),openDirectory=opendir}={}) {
  if(platform!=='darwin')return {status:'not-required'};
  const directory=path.posix.join(home,'Library','Group Containers','UBF8T346G9.Office','FontCache');
  let handle;
  try {
    handle=await openDirectory(directory);
    await handle.read();
    return {status:'ready'};
  } catch(error) {
    // Match the SDK's optional font-source handling; system fonts remain available.
    if(['ENOENT','ENOTDIR'].includes(error.code))return {status:'absent'};
    if(['EACCES','EPERM'].includes(error.code))return {status:'restricted'};
    throw error;
  } finally {
    await handle?.close();
  }
}
