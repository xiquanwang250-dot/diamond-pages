"""Seven-day card-pack auction snapshots, weighted by observed purchase counts."""
from collections import defaultdict
from pathlib import Path
import copy
import json
import time

SHOWTIME = {'93310', '93810', '92110', '93610', '94110', '92210'}


def weighted(rows):
    count = sum(row['count'] for row in rows)
    if count <= 0:
        return None
    return dict(sampleCount=count, top1Rate=100*sum(r['count']*r['firstRate'] for r in rows)/count,
                top3Rate=100*sum(r['count']*r['top3Rate'] for r in rows)/count,
                averageRank=sum(r['count']*r['avgPlacement'] for r in rows)/count)


def exclusion(detail):
    rounds = detail.get('auctionRounds', [])
    has_eighth = any(r.get('ordinal') == 8 and r.get('sampleCount', 0) > 0 for r in rounds)
    few_heroes = len(detail.get('heroes', [])) < 6
    poor_rank = detail.get('avgPlacement', 1) >= 5
    zero_none = any(c.get('count', 0) > 0 and not c.get('cardId') and c.get('firstRate') == 0
                    and c.get('top3Rate') == 0 for r in rounds for c in r.get('cards', []))
    if not has_eighth and ((few_heroes and poor_rank) or (zero_none and (few_heroes or poor_rank))):
        return '疑似退出：无有效第八轮，结合人数、平均名次或未购买全零记录'
    return None


def collect(site_data, stamp, client, version, catalog, selected=None, cache_root=None):
    """Fetch serially. Completed pack queries can resume within six hours."""
    base = dict(version=version, gameType='4', subModeName='', time=7, operator='AND',
                advancedMode=False, filters=[], exclusions=[], page=1, pageSize=12,
                minimumCount=10, sortBy='appearanceRate', groupingMode='rosterSimilarity')
    cache = cache_root or site_data.parent / '.refresh-state' / 'packs'
    cache.mkdir(parents=True, exist_ok=True)
    old = client.read(site_data/'data.json')
    old_names = {p['name']: p for p in old['packs']}
    summary = client.query({**base, 'pageSize': 1, 'filterTargetTypes': ['initialPacks']}, '/wzwxq/explore')
    summaries = summary.get('initialPacks', [])
    if not summaries:
        raise ValueError('初始卡包统计为空。')
    if selected:
        summaries = [row for row in summaries if str(row['id']) in selected]
    names = {str(p['id']): p for p in catalog['packs']}
    missing = [str(row['id']) for row in summaries if str(row['id']) not in names]
    if missing:
        raise ValueError('新卡包编号缺少官方名称映射：'+','.join(missing))
    packs, items, baselines, audits, details, match_packs = [], [], [], [], [], []
    for position, pack_stat in enumerate(summaries, 1):
        pack_id = str(pack_stat['id'])
        identity = names[pack_id]
        name = identity['name']
        key = old_names.get(name, {}).get('key', 'datawxq-pack-'+pack_id)
        print(f'卡包 {position}/{len(summaries)}：{name}', flush=True)
        cache_path = cache / f'{version}-{pack_id}-all-7-min10-details-v2.json'
        saved = client.read(cache_path) if cache_path.exists() else None
        cached = saved and time.time()-saved.get('createdAt', 0) < 6*3600
        if cached:
            searches, fetched = saved['search'], saved['details']
        else:
            searches = client.query({**base, 'initialPackId': pack_id}, '/wzwxq/lineups/search')
            search_rows = list(searches.get('lineups', []))
            total = int(searches.get('total', 0))
            for page in range(2, (total+11)//12+1):
                result = client.query({**base, 'initialPackId': pack_id, 'page': page}, '/wzwxq/lineups/search')
                search_rows.extend(result.get('lineups', []))
            if len(search_rows) != total or len({r['lineupKey'] for r in search_rows}) != total:
                raise ValueError('卡包阵容分页缺失或重复：'+name)
            if sum(r['count'] for r in search_rows) > searches.get('sampleCount', 0)*1.01+1:
                raise ValueError('阵容场次超过卡包样本，疑似重叠，停止加权：'+name)
            searches['lineups'] = [row for row in search_rows if row.get('count', 0) >= 10]
            fetched = []
        if not cached or not saved.get('complete', True):
            done = {d.get('requestedLineupKey', d['lineupKey']) for d in fetched}
            skipped = list(saved.get('skipped', [])) if cached else []
            for row in searches['lineups']:
                if row['lineupKey'] in done or row['lineupKey'] in skipped:
                    continue
                try:
                    detail = client.query({**base, 'initialPackId': pack_id, 'lineupKey': row['lineupKey']},
                                          '/wzwxq/lineups/detail')
                except client.NoSamples:
                    skipped.append(row['lineupKey'])
                    client.write(cache_path, dict(createdAt=time.time(), search=searches, details=fetched, skipped=skipped, complete=False))
                    continue
                detail['requestedLineupKey'] = row['lineupKey']
                fetched.append(detail)
                client.write(cache_path, dict(createdAt=time.time(), search=searches, details=fetched, skipped=skipped, complete=False))
            client.write(cache_path, dict(createdAt=time.time(), search=searches, details=fetched, skipped=skipped, complete=True))
        seen, kept, removed = set(), [], []
        for detail in fetched:
            if detail.get('count', 0) < 10:
                continue
            resolved = detail['lineupKey']
            if resolved in seen:
                removed.append(dict(key=resolved, reason='相同返回阵容去重'))
                continue
            seen.add(resolved)
            reason = exclusion(detail)
            if reason:
                removed.append(dict(key=resolved, reason=reason))
            else:
                kept.append(detail)
        if sum(d.get('count', 0) for d in kept) > searches.get('sampleCount', 0)*1.01+1:
            raise ValueError('详情场次超过卡包样本，停止重复计权：'+name)
        groups, none_groups, denominators = defaultdict(list), defaultdict(list), defaultdict(int)
        ambiguous = False
        for detail in kept:
            for auction in detail.get('auctionRounds', []):
                ordinal = auction['ordinal']
                cards = auction.get('cards', [])
                special = ordinal == 2 and any(str(c.get('cardId')) in SHOWTIME for c in cards)
                ambiguous = ambiguous or special
                for stage in ('normal', 'showtime') if special else ('normal',):
                    denominators[(ordinal, stage)] += auction.get('sampleCount', 0)
                for card in cards:
                    if card.get('count', 0) <= 0:
                        continue
                    for field in ('firstRate', 'top3Rate'):
                        client.number(card, field, 0, 1)
                    client.number(card, 'avgPlacement', 1, 6)
                    card_id = str(card.get('cardId') or '')
                    stage = 'showtime' if ordinal == 2 and card_id in SHOWTIME else 'normal'
                    if not card_id:
                        none_groups[(ordinal, 'normal')].append(card)
                        continue
                    if ordinal == 2 and not card_id.startswith('810') and card_id not in SHOWTIME:
                        raise ValueError('第二轮出现未分类事件拍品：'+card_id)
                    groups[(ordinal, stage, card_id, card['cardName'])].append(card)
        # Combined empty-purchase records approximate the normal second auction.
        # Showtime still has no separately identifiable baseline.
        for (ordinal, stage, card_id, card_name), rows in groups.items():
            value = weighted(rows)
            items.append({'阵容': name, '阵容标识': key, '回合': ordinal, '名称': card_name,
                          '类型': 'equipment' if card_id.startswith('64') else 'talent', 'id': card_id,
                          '平均排名': value['averageRank'], '第一名比例(%)': value['top1Rate'],
                          '前三比例(%)': value['top3Rate'], '样本数': value['sampleCount'],
                          '使用率(%)': 100*value['sampleCount']/denominators[(ordinal, stage)],
                          'auctionStage': stage, '描述': '', 'icon': None})
        for (ordinal, stage), rows in none_groups.items():
            baselines.append(dict(packKey=key, round=ordinal, stage=stage, **weighted(rows)))
        pack = dict(key=key, name=name, sourcePackId=pack_id, baselinePolicy='observed',
                    top1Rate=pack_stat['firstRate']*100, top3Rate=pack_stat['top3Rate']*100,
                    averageRank=pack_stat['avgPlacement'], sampleCount=pack_stat['count'],
                    sampleShare=100*pack_stat['count']/summary['initialPackCoverage']['knownCount'],
                    icon=old_names.get(name, {}).get('icon'), category=identity.get('category', '卡包'))
        packs.append(pack)
        candidates = []
        by_requested = {d.get('requestedLineupKey', d['lineupKey']): d for d in fetched}
        top_rows = sorted(searches['lineups'], key=lambda r: (-r['count'], r['lineupKey']))[:2]
        for source_row in top_rows:
            detail = by_requested.get(source_row['lineupKey'])
            if detail is None:
                raise ValueError('前两个阵容缺少详情：'+name)
            if any(not isinstance(detail.get(k), list) for k in ('heroes', 'variants', 'heroEquipment', 'recommendedUnits')):
                raise ValueError('前两个阵容详情字段不完整：'+name)
            expected = {hero.get('name') for hero in source_row.get('heroes', []) if hero.get('name')}
            actual = {hero.get('name') for hero in detail['heroes'] if hero.get('name')}
            if expected and len(expected & actual) / len(expected) < .75:
                raise ValueError('搜索阵容与详情英雄差异过大：'+name)
            public_fields = ('lineupKey', 'heroes', 'count', 'appearanceRate', 'avgPlacement',
                             'firstRate', 'top3Rate', 'variants', 'heroEquipment', 'recommendedUnits')
            row = {field: copy.deepcopy(detail[field]) for field in public_fields if field in detail}
            row['lookupKey'] = source_row['lineupKey']
            row['_snapshot'] = dict(status='current', query={**base, 'initialPackId': pack_id}, fetchedAt=stamp)
            for field in ('variants', 'heroEquipment', 'recommendedUnits'):
                row.setdefault(field, [])
            details.append(row)
            candidates.append(dict(lineupIndex=len(details), lineupKey=source_row['lineupKey'],
                                   lineupName='、'.join(h['name'] for h in source_row['heroes']),
                                   matchedHeroes=[h['name'] for h in source_row['heroes']],
                                   score=100*source_row['count']/max(1, searches.get('sampleCount', 0)),
                                   retained=True, matchType='卡包实际对局', count=source_row['count']))
        if candidates:
            gap = candidates[0]['score']-(candidates[1]['score'] if len(candidates)>1 else 0)
            strong = candidates[0]['count'] >= 50 and candidates[0]['score'] >= 60 and gap >= 20
            match_packs.append(dict(packKey=key, packName=name,
                                    status='高匹配候选' if strong else '多个候选', candidates=candidates))
        audits.append(dict(packId=pack_id, name=name, searchSampleCount=searches.get('sampleCount'),
                           kept=len(kept), excluded=removed, eventBaselineAmbiguous=ambiguous,
                           cachedAt=saved.get('createdAt') if saved else None))
    if not items:
        raise ValueError('未得到有效拍卖统计。')
    meta = dict(days=7, venue='all', lineupMinimumCount=10, version=version, fetchedAt=stamp, updatedAt=stamp,
                source=client.DATAWXQ, algorithm='maxent-v1', constraints=3, baselinePolicy='observed',
                top3Observed=True, sampleCountsObserved=True, auctionRounds=list(range(1, 9)),
                note='卡包筛选阵容后按实际拍品场次加权；前三率为观测值，亚军和季军为三约束最大熵估计。')
    data = dict(packs=packs, talents=items, baselines=baselines, meta=meta)
    mapping = dict(packs=match_packs, meta=dict(note='按卡包搜索场次选择前两个阵容；搜索与详情时间不同，场次可能变化。'))
    return data, dict(details=details, meta=dict(query=base, downloadedAt=stamp, detailFailures=0)), mapping, audits


def refresh(site, client, version=None, selected=None):
    """Only publish after all selected packs and pages are fully rendered."""
    site = site.resolve()
    version = version or client.latest_version()
    catalog = getattr(client.session(), 'catalog', None) or client.read(Path(__file__).with_name('datawxq_pack_catalog.json'))
    stamp = client.datetime.now(client.timezone.utc).isoformat()
    with client.tempfile.TemporaryDirectory(prefix='observed-refresh-', dir=site.parent) as temporary:
        stage = Path(temporary)/'site'
        client.shutil.copytree(site/'data', stage/'data')
        data, details, mapping, audit = collect(stage/'data', stamp, client, version, catalog, selected,
                                               cache_root=site/'.refresh-state'/'packs')
        for name, value in [('data.json', data), ('pack_lineup_matches.json', mapping), ('auction_audit.json', audit)]:
            client.write(stage/'data'/name, value)
        (stage/'data/datawxq_master_details.json').write_text(json.dumps(details, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        for index, row in enumerate(details['details'], 1):
            client.write(stage/'data/lineups'/f'{index}.json', dict(detail=row, meta=details['meta']))
        import fetch_datawxq_details as reports
        reports.ROOT = stage
        reports.HTML_DIR = stage/'data/datawxq_details'
        reports.write_reports(details)
        links = ''.join('<li>'+client.escape(p['packName'])+'：'+str(len(p['candidates']))+'个实际对局候选</li>' for p in mapping['packs'])
        (stage/'data/pack_lineup_matches.html').write_text('<!doctype html><meta charset="utf-8"><h1>全部分场卡包实际对局对应</h1><ul>'+links+'</ul>', encoding='utf-8')
        result = dict(updatedAt=stamp, runId=client.os.environ.get('GITHUB_RUN_ID'), days=7,
                      venue='all', version=version, packs=len(data['packs']), offers=len(data['talents']),
                      lineups=len(details['details']), detailSlots=len(details['details']),
                      detailFailures=0, iconFailures=0, relationshipStrategy='observed-pack-queries')
        client.write(stage/'data/update.json', result)
        backup = site/('.data-before-refresh-'+str(time.time_ns()))
        client.os.replace(site/'data', backup)
        try:
            client.shutil.move(str(stage/'data'), str(site/'data'))
        except BaseException:
            client.os.replace(backup, site/'data')
            raise
        if client.os.environ.get('GITHUB_ACTIONS') == 'true':
            client.shutil.rmtree(backup)
        print(json.dumps(result, ensure_ascii=False), flush=True)
        return result
