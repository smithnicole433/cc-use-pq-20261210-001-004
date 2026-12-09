import { readFile } from 'node:fs/promises';

function format(value) {
  const first = value.initial.scripts;
  const after = value.ending.scripts;
  return {
    构建: value.mode,
    浏览器: value.browser,
    工况: value.mobile ? '窄屏降速' : '桌面',
    首屏脚本字节: first.body,
    首屏请求数: first.count,
    交互脚本字节: after.body-first.body,
    累计接口字节: value.ending.service.body,
    布局位移: Number(value.ending.shift.toFixed(3)),
  };
}

async function main(path) {
  if (!path) throw new Error('请提供浏览器观测文件');
  const document = JSON.parse(await readFile(path,'utf8'));
  const rows = document.initial ? [document] : Object.values(document);
  if (!rows.length) throw new Error('文件没有浏览器观测');
  console.table(rows.map(format));
}

main(process.argv[2]).catch(error=>{
  console.error(error);
  process.exitCode=1;
});
