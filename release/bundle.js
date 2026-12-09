import { rollup } from 'rollup';
import { copyFile,mkdir,mkdtemp,readFile,rename,rm,writeFile } from 'node:fs/promises';
import { dirname,join,resolve } from 'node:path';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = fileURLToPath(new URL('..',import.meta.url));

export async function build(mode='split', dest=join(root,'dist')) {
  if (!['split','full'].includes(mode)) throw new Error('构建模式须为 split 或 full');
  const out = resolve(dest);
  await mkdir(dirname(out),{recursive:true});
  const tmp = await mkdtemp(join(dirname(out),'.lane-'));
  let graph;
  try {
    graph = await rollup({input:join(root,'web/shell.js')});
    const {output} = await graph.write({
      dir:join(tmp,'module'),format:'es',inlineDynamicImports:mode==='full',
      entryFileNames:'[name]-[hash].js',chunkFileNames:'[name]-[hash].js',
    });
    const scripts = output.filter(item=>item.type==='chunk').map(item=>({
      id:item.name, path:'/module/'+item.fileName, entry:item.isEntry, dynamic:item.dynamicImports,
      bytes:Buffer.byteLength(item.code),gzip:gzipSync(item.code).length,
    }));
    const template = await readFile(join(root,'web/index.html'),'utf8');
    await writeFile(join(tmp,'index.html'),template.replace('/ENTRY',scripts.find(item=>item.entry).path));
    await copyFile(join(root,'web/lane.css'),join(tmp,'lane.css'));
    const manifest = {mode,scripts};
    await writeFile(join(tmp,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
    await rm(out,{recursive:true,force:true});
    await rename(tmp,out);
    return manifest;
  } finally {
    await graph?.close();
    await rm(tmp,{recursive:true,force:true});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const mode = process.argv[2] ?? 'split';
  console.log(JSON.stringify(await build(mode,mode==='full' ? join(root,'reports/full') : undefined),null,2));
}
