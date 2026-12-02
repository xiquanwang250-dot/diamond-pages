/* 与 model_maxent.py 对照的正式浏览器最大熵模型；旧工具函数只用于实测分层。 */
(()=>{
'use strict';
const engine=globalThis.DiamondEngine,empiricalCalculate=engine.calculate,round=engine.round,maxBid=engine.maxBid,EPS=1e-10,BASELINE_SMOOTHING=.1;
const payouts={normal:[.5,.3,.2,0,0,0],winner_take_all:[1,0,0,0,0,0]},cache=new Map();
function num(o,...keys){for(const k of keys){const v=o[k];if(v===null||v===undefined||typeof v==='object'||(typeof v==='string'&&!v.trim()))continue;const n=Number(v);if(Number.isFinite(n))return n;}return null;}
function distribution(p,avg){const key=p+':'+avg;if(cache.has(key))return cache.get(key);if(!Number.isFinite(p)||p<0||p>1||!Number.isFinite(avg))throw Error('夺冠率或平均名次无效。');if(avg<2-p-EPS||avg>6-5*p+EPS)throw Error('夺冠率与平均名次无法同时组成合法的六人名次分布。');let probs;
 if(p===1)probs=[1,0,0,0,0,0];else{const m=(avg-p)/(1-p);if(Math.abs(m-2)<=EPS)probs=[p,1-p,0,0,0,0];else if(Math.abs(m-6)<=EPS)probs=[p,0,0,0,0,1-p];else{let low=-100,high=100,weights;for(let i=0;i<90;i++){const lam=(low+high)/2,exponents=[2,3,4,5,6].map(k=>lam*k),maximum=Math.max(...exponents);weights=exponents.map(x=>Math.exp(x-maximum));const mean=weights.reduce((a,w,j)=>a+(j+2)*w,0)/weights.reduce((a,b)=>a+b,0);if(mean<m)low=lam;else high=lam;}const total=weights.reduce((a,b)=>a+b,0);probs=[p,...weights.map(w=>w/total*(1-p))];}}
 if(cache.size>20000)cache.clear();cache.set(key,probs);return probs;
}
function bounds(p,avg,event='normal'){distribution(p,avg);const payout=payouts[event];if(p===1)return [payout[0],payout[0]];const m=(avg-p)/(1-p),possible=[];for(let a=2;a<=6;a++)for(let b=a;b<=6;b++){let q;if(a===b){if(Math.abs(m-a)>EPS)continue;q=1;}else{q=(b-m)/(b-a);if(q < -EPS||q>1+EPS)continue;q=Math.max(0,Math.min(1,q));}possible.push(p*payout[0]+(1-p)*(q*payout[a-1]+(1-q)*payout[b-1]));}return [Math.min(...possible),Math.max(...possible)];}
function observedDistribution(p, top3, avg) {
 if (![p,top3,avg].every(Number.isFinite) || p<0 || top3<p || top3>1) throw Error('观测登顶率和前三率无效。');
 const a=top3-p, b=1-top3, minimum=p+2*a+4*b, maximum=p+3*a+6*b;
 if (avg<minimum-.0005 || avg>maximum+.0005) throw Error('观测登顶率、前三率和平均名次不一致。');
 const target=Math.max(minimum,Math.min(maximum,avg));
 function at(lambda) {
  const probabilities=[p];
  for (const [ranks,mass] of [[[2,3],a],[[4,5,6],b]]) {
   const logs=ranks.map(k=>lambda*k), maximum=Math.max(...logs);
   const weights=logs.map(x=>Math.exp(x-maximum)), total=weights.reduce((s,x)=>s+x,0);
   probabilities.push(...weights.map(w=>mass*w/total));
  }
  return probabilities;
 }
 let low=-1000, high=1000;
 for(let i=0;i<100;i++) {
  const lambda=(low+high)/2, mean=at(lambda).reduce((s,x,i)=>s+(i+1)*x,0);
  if(mean<target) low=lambda; else high=lambda;
 }
 const base=p+3*a+4*b, fixed=.5*p+.2*a;
 return {probs:at((low+high)/2),low:fixed+.1*Math.max(0,base-target),high:fixed+.1*Math.min(a,base+2*b-target)};
}
function estimate(obj,pool,event='normal'){let p=num(obj,'top1Rate','第一名比例(%)');const avg=num(obj,'averageRank','平均排名');if(p===null||p<0||p>100)throw Error('缺少有效夺冠率。');p/=100;if(event==='winner_take_all')return {p1:p,p2:null,p3:null,top3:null,avg,probabilities:null,reward_ratio:p,reward:pool*p,low:p,high:p};if(avg===null)throw Error('缺少有效平均名次。');const observed=num(obj,'top3Rate','前三比例(%)'), fit=observed===null?null:observedDistribution(p,observed/100,avg),probs=fit?fit.probs:distribution(p,avg),ratio=probs.reduce((a,v,i)=>a+v*payouts[event][i],0),[low,high]=fit?[fit.low,fit.high]:bounds(p,avg,event);return {p1:p,p2:probs[1],p3:probs[2],top3:probs[0]+probs[1]+probs[2],avg,probabilities:probs,reward_ratio:ratio,reward:pool*ratio,low,high};}
function strictBaseline(pack,items,pool,manual=null,event='normal'){
 if(manual!==null){const probs=[1,2,3,4,5,6].map(k=>Number(k===manual)),ratio=payouts[event][manual-1];return [{p1:probs[0],p2:probs[1],p3:probs[2],top3:probs[0]+probs[1]+probs[2],avg:manual,probabilities:probs,reward_ratio:ratio,reward:pool*ratio,low:ratio,high:ratio,residual:null,source:'手动确定名次情景'},['手动名次是假设情景，不是模型预测。']];}
 if(items.length&&items.every(item=>item.auctionStage==='showtime')){
  const candidates=[];for(const item of items){try{candidates.push({value:estimate(item,pool,event),name:item['名称']})}catch{}}
  candidates.sort((a,b)=>a.value.reward_ratio-b.value.reward_ratio);
  if(!candidates.length)return [null,['大显身手没有有效拍品收益，无法建立近似基线。']];
  const candidate=candidates[0];return [{...candidate.value,residual:null,source:'大显身手最低收益拍品：'+candidate.name+'（近似不买）',approximate:true},['大显身手以本阶段最低预期收益拍品近似不买基线，并非真实未购买统计。']];
 }
 if(pack.baselinePolicy==='observed') {
  const observed=pack.observedBaseline;
  if(!observed?.sampleCount) return [null,['该拍卖缺少可区分且有效的未购买记录，停止出价。']];
  try { return [{...estimate(observed,pool,event),residual:null,source:'网站未购买记录（清理后按场次加权）',approximate:false},['未购买与购买统计仍存在局势和选择差异，不保证因果收益。']]; }
  catch(error) { return [null,[error.message]]; }
 }
 if(!items.length)return [null,['本轮没有拍品，无法反推基准。']];const p=num(pack,'top1Rate','第一名比例(%)'),avg=num(pack,'averageRank','平均排名');if(p===null||p<0||p>100)return [null,['缺少阵容整体夺冠率。']];if(event==='normal')try{estimate(pack,pool,event)}catch(e){return [null,['阵容整体指标无效：'+e.message]];}
 let usage=0,champions=0,ranks=0;for(const item of items){const u=num(item,'usageRate','使用率(%)'),rate=num(item,'top1Rate','第一名比例(%)'),rank=num(item,'averageRank','平均排名');if(u===null||u<0||u>100||rate===null||rate<0||rate>100)return [null,['本轮有拍品缺少有效使用率或夺冠率，停止反推。']];if(event==='normal')try{estimate(item,pool,event)}catch(e){return [null,['本轮拍品指标无效：'+e.message]];}usage+=u/100;champions+=u/100*rate;if(rank!==null)ranks+=u/100*rank;}
 const residual=1-usage;if(residual<.1-EPS)return [null,['未覆盖使用率不足10%，停止反推；可指定手动不买名次。']];const rawRate=(p-champions)/residual,rawAvg=avg===null?null:(avg-ranks)/residual;let base;try{base=estimate({top1Rate:rawRate,averageRank:rawAvg},pool,event)}catch(e){return [null,['反推基准不合理：'+e.message]];}
 return [{...base,residual:residual*100,source:event==='normal'?'未覆盖人群最大熵估计':'未覆盖人群夺冠率估计'},['自动基准仅是未覆盖人群的历史估计，可能包含被筛除的拍品，不等同真实不买对局。']];
}
const fitCache=new Map();
function regularizedDistribution(prior,r,t1,tmean){
 const key=JSON.stringify([prior,r,t1,tmean]);if(fitCache.has(key))return fitCache.get(key);
 const features=prior.map((_,i)=>[Number(i===0),i/5]),logs=prior.map(p=>Math.log(Math.max(p,1e-12))),tau2=BASELINE_SMOOTHING**2;
 function state(beta){const z=logs.map((v,i)=>v-beta[0]*features[i][0]-beta[1]*features[i][1]),top=Math.max(...z),weights=z.map(v=>Math.exp(v-top)),total=weights.reduce((a,b)=>a+b,0),q=weights.map(v=>v/total),mean=[0,1].map(j=>q.reduce((s,v,i)=>s+v*features[i][j],0)),objective=.5*tau2*beta.reduce((s,v)=>s+v*v,0)+r*r*(top+Math.log(total))+r*(t1*beta[0]+tmean*beta[1]);return {q,mean,objective};}
 let beta=[0,0];for(let k=0;k<80;k++){const {q,mean,objective}=state(beta),grad=[t1,tmean].map((t,j)=>tau2*beta[j]-r*r*mean[j]+r*t);if(Math.max(...grad.map(Math.abs))<1e-12)break;
 const cov=(a,b)=>q.reduce((s,v,i)=>s+v*features[i][a]*features[i][b],0)-mean[a]*mean[b],h00=tau2+r*r*cov(0,0),h01=r*r*cov(0,1),h11=tau2+r*r*cov(1,1),det=h00*h11-h01*h01,step=[(h11*grad[0]-h01*grad[1])/det,(h00*grad[1]-h01*grad[0])/det];let scale=1,candidate;for(let j=0;j<35;j++){candidate=beta.map((v,i)=>v-scale*step[i]);if(state(candidate).objective<=objective+1e-15)break;scale*=.5;}beta=candidate;
 }const result=state(beta).q;if(fitCache.size>20000)fitCache.clear();fitCache.set(key,result);return result;
}
function baseline(pack,items,pool,manual=null,event='normal'){
 const [exact,messages]=strictBaseline(pack,items,pool,manual,event);if(exact!==null||manual!==null||!items.length||pack.baselinePolicy==='observed')return [exact,messages];
 try{const overall=estimate(pack,pool,event),p=overall.p1,avg=num(pack,'averageRank','平均排名');let prior;if(event==='normal')prior=distribution(p,avg);else{try{prior=distribution(p,avg)}catch{prior=[p,...Array(5).fill((1-p)/5)];}}
 let usage=0,champions=0,means=0;for(const item of items){const u=num(item,'usageRate','使用率(%)'),rate=num(item,'top1Rate','第一名比例(%)'),rank=num(item,'averageRank','平均排名');if(u===null||u<0||u>100||rate===null||rate<0||rate>100)throw Error('拍品指标缺失或无效。');if(event==='normal')estimate(item,pool,event);usage+=u/100;champions+=u/100*rate/100;if(event==='normal')means+=u/100*(rank-1)/5;}
 const r=Math.max(0,1-usage),targetMean=event==='normal'?(avg-1)/5-means:0;let base;
 if(event==='winner_take_all'){let low=1e-12,high=1-1e-12;const priorP=Math.max(low,Math.min(high,p)),target=p-champions;for(let i=0;i<90;i++){const x=(low+high)/2,derivative=r*(r*x-target)+BASELINE_SMOOTHING**2*Math.log(x*(1-priorP)/((1-x)*priorP));if(derivative<0)low=x;else high=x;}base=estimate({top1Rate:round((low+high)/2,12)*100,averageRank:avg},pool,event);}
 else{const q=regularizedDistribution(prior,r,p-champions,targetMean);base=estimate({top1Rate:round(q[0],12)*100,averageRank:round(q.reduce((s,v,i)=>s+(i+1)*v,0),12)},pool,event);}
 Object.assign(base,{residual:r*100,source:r>EPS?'正则化最大熵不买估计（近似）':'整体表现参考基准（无法识别不买人群）',approximate:true});
 const reason=messages.join(' ').replace('停止反推；可指定手动不买名次。','').replace('停止反推。','');return [base,[`自动基准采用近似估计，原因：${reason}。以当前整体最大熵分布作先验，平滑强度0.1；结果依赖模型假设，不是真实不买对局收益。`,'分布可行范围仅针对估计出的矩约束，不包含自动基准估计误差；并非置信区间。']];
 }catch{return [null,messages];}
}
function evaluate(pack,items,item,pool=10000,safety=.7,manual=null,budget=null,mode='same_price',event='normal',baseResult=null){const [base,messages]=baseResult||baseline(pack,items,pool,manual,event),warnings=[...messages];let bought=null;try{bought=estimate(item,pool,event)}catch(e){warnings.push('天赋估值停止：'+e.message)}const delta=base&&bought?pool*(bought.reward_ratio-base.reward_ratio):null,theoretical=delta===null?null:maxBid(pool,bought.reward_ratio,base.reward_ratio,mode),low=delta===null?null:maxBid(pool,bought.low,base.high,mode),high=delta===null?null:maxBid(pool,bought.high,base.low,mode);const bid=theoretical===null?null:Math.floor(Math.min(theoretical*safety,budget??Infinity)/200)*200,robust=low===null?null:Math.floor(Math.min(low*safety,budget??Infinity)/200)*200;if(delta!==null&&delta<0)warnings.push('未观察到正的历史收益增量；这不证明天赋本身有负面效果。');if(delta!==null&&theoretical===null)warnings.push('理论价无有限上限，无法给出可靠建议。');if(num(item,'sampleCount','样本数')===null)warnings.push('实际样本数未知，不生成样本置信区间。');warnings.push(event==='normal'?'亚军、季军概率由最大熵模型推算；上下界是分布可行范围，不是置信区间。':'夺冠独享直接采用历史夺冠率，未进行事件分层，不保证因果效果。');return {base,bought,delta,theoretical_bid:theoretical,bid,theoretical_low:low,theoretical_high:high,robust_bid:robust,warnings};}
function number(p,key,def,lo,hi,integer=false){const raw=Object.hasOwn(p,key)?p[key]:def;if(raw===null||raw===''||Array.isArray(raw)||typeof raw==='object')throw Error(key+' 必须是有效数字。');const value=Number(raw);if(!Number.isFinite(value)||value<lo||value>hi||(integer&&!Number.isInteger(value)))throw Error(key+' 超出有效范围。');return value;}
function calculate(data,p,records=[]){
 if(p.empirical){const result=empiricalCalculate(data,p,records);result.algorithm='empirical';return result;}
 const rnd=number(p,'round',1,1,12,true),pool=number(p,'pool',10000,0,1e12),safety=number(p,'safety',.7,0,1),manual=p.manual_rank==null||p.manual_rank===''?null:number(p,'manual_rank',null,1,6,true),budget=p.budget==null||p.budget===''?null:number(p,'budget',null,0,1e12),event=p.event??'normal',mode=p.auction_mode??'same_price';
 if(!Object.hasOwn(payouts,event))throw Error('未知特殊事件。');if(!['same_price','no_sale'].includes(mode))throw Error('未知成交假设。');let pack=data.packs.find(r=>r.key===p.pack);if(!pack)throw Error('没有找到该卡包。');const stage=p.auction_stage??'normal';if(!['normal','showtime'].includes(stage))throw Error('未知拍卖阶段。');pack={...pack,observedBaseline:(data.baselines||[]).find(b=>b.packKey===p.pack&&b.round===rnd&&b.stage===stage)};const items=data.talents.filter(t=>t['阵容标识']===p.pack&&t['回合']===rnd&&(t.auctionStage??'normal')===stage);if(!items.length)throw Error('该轮次暂无拍品数据。');const baseResult=baseline(pack,items,pool,manual,event);
 const rows=items.map(item=>{const x=evaluate(pack,items,item,pool,safety,manual,budget,mode,event,baseResult),b=x.base,t=x.bought;return {...item,'P1(%)':t?round(t.p1*100,2):null,'P2估计(%)':t?.p2==null?null:round(t.p2*100,2),'P3估计(%)':t?.p3==null?null:round(t.p3*100,2),'前三比例(%)':t?.top3==null?null:round(t.top3*100,2),'天赋预期收益':t?round(t.reward):null,'反推不买冠军率(%)':b?round(b.p1*100,2):null,'反推不买前三率(%)':b?.top3==null?null:round(b.top3*100,2),'反推不买平均排名':b?.avg==null?null:round(b.avg,3),'未覆盖使用率(%)':b?.residual==null?null:round(b.residual,2),'不买预期收益':b?round(b.reward):null,'天赋收益增量':round(x.delta),'建议最高出价':p.conservative?x.robust_bid:x.bid,'理论最高出价':round(x.theoretical_bid,2),'理论价区间下限':round(x.theoretical_low,2),'理论价区间上限':round(x.theoretical_high,2),'稳健建议价':x.robust_bid,'样本数':item['样本数']??null,'样本层级':'未知','概率来源':event==='winner_take_all'?'观测夺冠率':'登顶率、前三率与平均名次约束的最大熵推算','前三率来源':item['前三比例(%)']!=null?'观测值':'模型推算','历史冠军率95%近似区间':null,'历史前三率95%近似区间':null,'特殊事件':event==='winner_take_all'?'夺冠独享':'普通分配','基准来源':b?.source||'无有效基准','P2:P3经验比例':t?.p3?t.p2/t.p3:null,'估值警告':x.warnings.join(' ')};});
 if(stage==='showtime')rows.sort((a,b)=>(b['天赋预期收益']??-1e30)-(a['天赋预期收益']??-1e30));
 else rows.sort((a,b)=>(a['建议最高出价']===null)-(b['建议最高出价']===null)||(b['建议最高出价']||0)-(a['建议最高出价']||0)||(b['天赋收益增量']??-1e30)-(a['天赋收益增量']??-1e30));let overview=null;try{overview=estimate(pack,pool,event)}catch{}
 return {pack:{...pack,top3Rate:overview?.top3==null?null:round(overview.top3*100,2)},round:rnd,pool,safety,rows,meta:data.meta||{},budget,event,auction_mode:mode,manual_rank:manual,baseline_source:baseResult[0]?.source||'无有效基准',baseline_approximate:!!baseResult[0]?.approximate,algorithm:'maxent-v1'};
}
globalThis.MaxentEngine={distribution,observedDistribution,bounds,estimate,strictBaseline,regularizedDistribution,baseline,evaluate,calculate};engine.calculate=calculate;
})();
