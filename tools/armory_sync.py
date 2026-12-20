#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
armory_sync.py — обновление armory.json из армори WoW Forever.

Запускается GitHub Actions раз в 30 минут (см. .github/workflows/armory.yml).
Читает state.json (список персонажей), качает страницы армори, извлекает данные
из встроенного JSON-блока <script id="model">, сохраняет:
  - armory.json        — сводка для сайта (локально, без внешних запросов из браузера);
  - avatars/<id>.jpg   — изображения персонажей;
  - avatars/icons/*.jpg — иконки профессий.
Внешние запросы выполняет только этот скрипт; посетители сайта ничего внешнего не грузят.
Требуется только стандартная библиотека Python.
"""

import json
import os
import re
import sys
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATE_FILE = os.path.join(ROOT, 'state.json')
OUT_FILE = os.path.join(ROOT, 'armory.json')
AVATARS_DIR = os.path.join(ROOT, 'avatars')
ICONS_DIR = os.path.join(AVATARS_DIR, 'icons')
SOURCES_FILE = os.path.join(AVATARS_DIR, 'sources.json')

UA = ('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')

PROF_RU = {
    'Alchemy': 'Алхимия', 'Blacksmithing': 'Кузнечное дело', 'Enchanting': 'Наложение чар',
    'Engineering': 'Инженерное дело', 'Herbalism': 'Травничество', 'Inscription': 'Начертание',
    'Jewelcrafting': 'Ювелирное дело', 'Leatherworking': 'Кожевничество', 'Mining': 'Горное дело',
    'Skinning': 'Снятие шкур', 'Tailoring': 'Портняжное дело', 'Cooking': 'Кулинария',
    'First Aid': 'Первая помощь', 'Fishing': 'Рыбная ловля', 'Archaeology': 'Археология',
}

STAT_RU = {
    'HEALTH': 'Здоровье', 'MANA': 'Мана', 'RAGE': 'Ярость', 'ENERGY': 'Энергия',
    'RUNIC_POWER': 'Сила рун',
    'STRENGTH': 'Сила', 'AGILITY': 'Ловкость', 'INTELLECT': 'Интеллект',
    'STAMINA': 'Выносливость', 'SPIRIT': 'Дух',
    'CRITICALSTRIKE': 'Критический удар', 'CRIT': 'Критический удар',
    'ATTACKPOWER': 'Сила атаки', 'ATTACK_POWER': 'Сила атаки',
    'SPELLPOWER': 'Сила заклинаний', 'ATTACKSPEED': 'Скорость атаки',
    'HASTE': 'Скорость', 'MASTERY': 'Мастерство', 'VERSATILITY': 'Универсальность',
    'ARMOR': 'Броня', 'BONUSARMOR': 'Бонусная броня',
    'BLOCK': 'Блокирование', 'DODGE': 'Уклонение', 'PARRY': 'Парирование',
    'AVOIDANCE': 'Избегание', 'LEECH': 'Вампиризм',
    'MOVEMENTSPEED': 'Скорость передвижения', 'MANAREGEN': 'Восстановление маны',
    'DAMAGE': 'Урон', 'ATTACKDPS': 'Урон в секунду',
}

STAT_ORDER = ['Здоровье', 'Сила', 'Ловкость', 'Интеллект', 'Выносливость', 'Дух',
              'Критический удар', 'Сила атаки', 'Сила заклинаний', 'Скорость атаки',
              'Скорость', 'Мастерство', 'Универсальность', 'Броня', 'Бонусная броня',
              'Блокирование', 'Уклонение', 'Парирование', 'Избегание', 'Вампиризм']

GEAR_SLOTS = ['head', 'neck', 'shoulder', 'back', 'chest', 'wrist', 'hand', 'waist',
              'leg', 'foot', 'leftFinger', 'rightFinger', 'leftTrinket', 'rightTrinket',
              'weapon', 'offhand', 'ranged']


def log(msg):
    print('[armory_sync] ' + msg, flush=True)


def http_get(url, timeout=30):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept-Language': 'ru-RU,ru;q=0.9'})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def load_json(path, default):
    try:
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path, data):
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write('\n')


def extract_model(html_text):
    """Достаёт JSON из <script id="model">model = {...}</script>."""
    m = re.search(r'<script id="model"[^>]*>', html_text)
    if not m:
        raise ValueError('не найден блок <script id="model"> (страница изменилась?)')
    start = html_text.index('model = ', m.end()) + len('model = ')
    data, _ = json.JSONDecoder().raw_decode(html_text, start)
    return data


def walk_stats(node, found):
    """Собирает статы вида {enum, value:{type, value}} из любой вложенности."""
    if isinstance(node, dict):
        enum = node.get('enum')
        val = node.get('value')
        if enum in STAT_RU and isinstance(val, dict) and 'value' in val:
            label = STAT_RU[enum]
            if label not in found:
                v = val['value']
                if val.get('type') == 'PERCENT':
                    pct = v * 100 if abs(v) <= 1 else v
                    found[label] = '%g%%' % round(pct, 1)
                else:
                    found[label] = int(v) if float(v).is_integer() else round(v, 1)
        for v in node.values():
            walk_stats(v, found)
    elif isinstance(node, list):
        for v in node:
            walk_stats(v, found)


def find_enchant(item):
    """Ищет строку чар у предмета (названия полей в армори могут отличаться)."""
    for e in item.get('enchantments') or []:
        disp = e.get('display_string') or e.get('name')
        if disp:
            return re.sub(r'^Чары:\s*', '', str(disp))
    for key in ('enchant', 'enchants', 'temporary_enchant', 'bonusEnchant'):
        node = item.get(key)
        if not node:
            continue
        if isinstance(node, str):
            return node
        if isinstance(node, dict):
            disp = node.get('display_string') or node.get('name') or node.get('display_name')
            if disp:
                return re.sub(r'^Чары:\s*', '', str(disp))
        if isinstance(node, list) and node:
            first = node[0]
            if isinstance(first, dict):
                disp = first.get('display_string') or first.get('name')
                if disp:
                    return re.sub(r'^Чары:\s*', '', str(disp))
    return None


def parse_character(model):
    ch = model['reactMounts'][0]['initialState']['character']

    full_name = (ch.get('name', '') + ' ' + ch.get('surname', '')).strip()
    out = {
        'ok': True,
        'fullName': full_name,
        'level': ch.get('level'),
        'race': (ch.get('race') or {}).get('name'),
        'class': (ch.get('class') or {}).get('name'),
        'faction': (ch.get('faction') or {}).get('name'),
        'gender': (ch.get('gender') or {}).get('name'),
        'guild': (ch.get('guild') or {}).get('name'),
        'ruleset': (ch.get('ruleset') or {}).get('name'),
        'updatedAt': (ch.get('lastUpdatedTimestamp') or {}).get('iso8601'),
        'checkedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'),
    }

    # статы
    found = {}
    walk_stats(ch.get('stats', {}), found)
    # эти характеристики в армори — проценты без знака %
    for lbl in ('Критический удар', 'Уклонение', 'Парирование', 'Избегание', 'Вампиризм'):
        if lbl in found and isinstance(found[lbl], (int, float)):
            found[lbl] = '%g%%' % round(found[lbl], 1)
    stats = [{'label': lbl, 'value': found[lbl]} for lbl in STAT_ORDER
             if lbl in found and found[lbl] not in (0, '0%', '0%%')]
    out['stats'] = stats

    # специализации
    specs = []
    for sp in ch.get('specs') or []:
        specs.append({'name': sp.get('name'), 'points': sp.get('spentPoints', 0)})
    out['specs'] = specs

    # профессии
    profs = []
    for group in ('primaries', 'secondaries'):
        for p in (ch.get('professions') or {}).get(group) or []:
            tiers = p.get('tiers') or []
            tier = max(tiers, key=lambda t: t.get('maxSkillPoints', 0)) if tiers else {}
            icon_url = (p.get('icon') or {}).get('url')
            icon_id = None
            if icon_url:
                icon_id = os.path.basename(icon_url.split('?')[0])
            profs.append({
                'name': PROF_RU.get(p.get('name'), p.get('name')),
                'current': tier.get('skillPoints', 0),
                'max': tier.get('maxSkillPoints', 0),
                'icon': 'avatars/icons/' + icon_id if icon_id else None,
                '_iconUrl': icon_url,
            })
    out['professions'] = profs

    # PvP
    pvp = ch.get('pvp') or {}
    out['pvp'] = {
        'honorableKills': (pvp.get('honorableKills') or {}).get('value', 0),
        'rank': (pvp.get('rank') or {}).get('value', 0),
    }

    # экипировка
    gear = ch.get('gear') or {}
    items = []
    for slot in GEAR_SLOTS:
        item = gear.get(slot)
        if not item:
            continue
        slot_name = (item.get('slot') or {}).get('name') or slot
        items.append({
            'slot': slot_name,
            'name': item.get('name'),
            'enchant': find_enchant(item),
        })
    out['gear'] = items

    # изображение персонажа: полный рендер (SD) > аватар
    media = ch.get('media') or {}
    img = ((media.get('main-sd-raw') or {}).get('url')
           or (media.get('avatar') or {}).get('url') or None)
    out['_avatarUrl'] = img
    return out


def download_assets(char_id, data, sources):
    # аватар персонажа
    avatar_url = data.pop('_avatarUrl', None)
    if avatar_url:
        ext = '.png' if avatar_url.lower().split('?')[0].endswith('.png') else '.jpg'
        dest = 'avatars/%s%s' % (char_id, ext)
        abs_dest = os.path.join(ROOT, dest)
        if sources.get(char_id) != avatar_url or not os.path.exists(abs_dest):
            try:
                os.makedirs(AVATARS_DIR, exist_ok=True)
                with open(abs_dest, 'wb') as f:
                    f.write(http_get(avatar_url))
                sources[char_id] = avatar_url
                log('аватар сохранён: ' + dest)
            except Exception as e:
                log('аватар не скачался (%s), берём прежний' % e)
                if not os.path.exists(abs_dest):
                    data['avatar'] = None
                    return
        data['avatar'] = dest

    # иконки профессий (статические иконки игры, без данных пользователя)
    for p in data.get('professions', []):
        icon_url = p.pop('_iconUrl', None)
        if not icon_url or not p.get('icon'):
            continue
        abs_icon = os.path.join(ROOT, p['icon'])
        try:
            os.makedirs(ICONS_DIR, exist_ok=True)
            if not os.path.exists(abs_icon):
                with open(abs_icon, 'wb') as f:
                    f.write(http_get(icon_url))
        except Exception as e:
            log('иконка не скачалась (%s): %s' % (e, p['icon']))
            p['icon'] = None


def main():
    state = load_json(STATE_FILE, {'characters': []})
    old = load_json(OUT_FILE, {'characters': {}})
    sources = load_json(SOURCES_FILE, {})

    result = {
        'fetchedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'),
        'characters': {},
    }

    chars = state.get('characters') or []
    if not chars:
        log('в state.json нет персонажей — нечего обновлять')

    for c in chars:
        cid = c.get('id')
        url = c.get('armoryUrl')
        if not cid:
            continue
        if not url:
            result['characters'][cid] = {'ok': False, 'error': 'не указана ссылка на армори'}
            continue
        try:
            html_text = http_get(url).decode('utf-8', errors='replace')
            model = extract_model(html_text)
            data = parse_character(model)
            download_assets(cid, data, sources)
            result['characters'][cid] = data
            log('обновлён %s: уровень %s' % (cid, data.get('level')))
        except Exception as e:
            prev = old.get('characters', {}).get(cid)
            if prev and prev.get('ok'):
                prev = dict(prev)
                prev['fetchError'] = str(e)
                result['characters'][cid] = prev
                log('ошибка для %s (%s) — оставлены прежние данные' % (cid, e))
            else:
                result['characters'][cid] = {'ok': False, 'error': str(e)}
                log('ошибка для %s: %s' % (cid, e))

    save_json(OUT_FILE, result)
    save_json(SOURCES_FILE, sources)
    log('готово: %d персонаж(ей) → armory.json' % len(result['characters']))
    return 0


if __name__ == '__main__':
    sys.exit(main())
