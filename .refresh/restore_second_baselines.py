"""Reaggregate existing raw cache only; never call the upstream website."""
import json
from pathlib import Path
from observed_auctions import exclusion, weighted


def restore(site):
    path = site / 'data/data.json'
    data = json.loads(path.read_text(encoding='utf-8'))
    if data.get('meta', {}).get('venue') != 'master' or data['meta'].get('days') != 7:
        raise ValueError('当前快照不是大师场七天数据，拒绝使用旧缓存恢复基准。')
    replacements = []
    for pack in data['packs']:
        cache = site / '.refresh-state/packs' / f"{data['meta']['version']}-{pack['sourcePackId']}-7.json"
        saved = json.loads(cache.read_text(encoding='utf-8'))
        if not saved.get('complete', True):
            raise ValueError('Incomplete cached pack: ' + pack['name'])
        seen, rows = set(), []
        for detail in saved['details']:
            if detail['lineupKey'] in seen:
                continue
            seen.add(detail['lineupKey'])
            if exclusion(detail):
                continue
            for auction in detail.get('auctionRounds', []):
                if auction['ordinal'] == 2:
                    rows.extend(c for c in auction.get('cards', []) if not c.get('cardId') and c.get('count', 0) > 0)
        if rows:
            replacements.append(dict(packKey=pack['key'], round=2, stage='normal', **weighted(rows)))
    data['baselines'] = [b for b in data['baselines'] if not (b['round'] == 2 and b['stage'] == 'normal')] + replacements
    data['meta']['secondRoundBaselinePolicy'] = 'combined-empty-purchases-for-normal'
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'Restored normal second-round baselines: {len(replacements)}/{len(data["packs"])}')


if __name__ == '__main__':
    restore(Path('.'))
