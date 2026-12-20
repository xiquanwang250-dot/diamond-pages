/* Keep the event auction separate from the normal second auction. */
(() => {
  const round = document.getElementById('round');
  const field = document.createElement('div');
  field.innerHTML = '<label for="auctionStage">第二轮拍卖阶段</label><select id="auctionStage"><option value="normal">正常拍卖</option><option value="showtime">大显身手 · 额外拍卖</option></select>';
  round.parentElement.after(field);
  const notice = document.createElement('p');
  notice.className = 'note';
  document.querySelector('.stats').after(notice);
  window.refreshObservedNotice = async () => {
    try {
      const response = await fetch('/api/data');
      const data = await response.json();
      notice.textContent = data.meta?.constraints === 3
        ? ` ${data.meta.season||''} · ${data.meta.version} · ${data.meta.venue==='all'?'全部分场':'大师场'} · 请求近 ${data.meta.days} 天 · ${data.meta.collectedPacks??data.packs.length} 个卡包。场次为实际购买次数。全场参考单独统计，不参与卡包排行。`
        : '当前仍为旧快照，新方案将在七天拍卖数据完整更新后生效。';
      if (data.meta?.lineupMinimumCount === 10) notice.textContent += ' 全部卡包均仅统计至少10场的阵容；拍品统计不涵盖被过滤的阵容。';
      else if (data.meta?.lineupMinimumCount) notice.textContent += ' 本快照前30个卡包包含至少1场的阵容，其余卡包仅包含至少10场的阵容；拍品统计不涵盖被过滤的阵容。';
      if (data.meta?.constraints === 3) {
        const note = document.querySelector('.results>.note');
        if (note) note.textContent = '使用实际登顶率、前三率、平均名次和样本数。未购买记录按场次加权；第二轮普通拍卖使用合并的未购买记录近似计算，可能含少量大显身手对局；大显身手额外拍卖按预期收益排序，采用本阶段最低收益拍品近似不买基线，计算收益增量和出价。只能筛除疑似退出的整组统计，无法识别其中每一场的退出原因。历史分组差异不代表购买后的因果提升。';
        document.getElementById('days').max = String(Math.max(30, data.meta.days || 7));
        document.getElementById('days').value = String(data.meta.days || 7);
        document.getElementById('days').disabled = true;
        document.getElementById('venue').value = data.meta.venue || 'master';
        document.getElementById('venue').disabled = true;
      }
    } catch { notice.textContent = '暂时无法确认数据快照版本。'; }
  };
  const stage = field.querySelector('select');
  function sync() {
    field.hidden = Number(round.value) !== 2;
    if (field.hidden) stage.value = 'normal';
  }
  stage.addEventListener('change', calculate);
  round.addEventListener('change', sync);
  new MutationObserver(sync).observe(round, {childList:true});
  sync();
  window.refreshObservedNotice();
})();
