import{Rp as e}from"./shared-0-B0hezq-B.js";import{Q as t,_zp as n}from"./cc6c6a818-CcJFM0mg.js";var r=/^([ \t]*)-(?=--)/;function i(e,t,i){let a=t.headerStart,o=a+t.header.length;e[a-1]==="\r"&&e[a]===`
`&&(a+=1),e[o-1]==="\r"&&e[o]===`
`&&--o,o=Math.max(a,o);let s=e.slice(a,o).split(n).map((e,t)=>t%2==0?i(e).replace(r,"$1\\x2d"):e.includes(`
`)?`
`:`${i(e)}\n`).join("");return{start:a,text:s,end:o}}function a(n,r=e){let a=t(n);if(!a)return r(n);let o=i(n,a,e),s=r(n.slice(0,o.start));return s+(s.endsWith(`
`)||o.text===""||o.text.startsWith(`
`)?"":`
`)+o.text+r(n.slice(o.end))}export{i as _ce,a as t};