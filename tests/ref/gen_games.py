"""Reference games from the original Python stack, for differential tests of the browser port.

Miai's native bots play complete games on Miai Riichi Viewer's own ``MahjongLiveTable``. Every step records what
the table offered and answered, so the TypeScript table replays the same walls and actions and must emit the same
options and events. Each finished game also records its hand results, its tenhou.net/6 log and, optionally, the
reference review of one seat.

Run with the reference interpreter from the viewer checkout:

    cd upstream/miai-riichi-viewer
    ../../.toolchain/pyref/bin/python ../../tests/ref/gen_games.py --out ../../tests/fixtures --games 6
"""

from __future__ import annotations

import argparse
import gzip
import json
from pathlib import Path
import time

import numpy as np

from mikiri import MikiriLibrary
from riichi_runtime.game.live_table import MahjongLiveTable, private
from riichi_runtime.game.mikiri_model import MikiriModel
from riichi_runtime.game.table_rules import TABLES
from riichi_runtime.game.tenhou6 import hand_results, tenhou6_log
from riichi_runtime.mahjax.red_mahjong.action import Action
from riichi_runtime.native_files import MIKIRI

from miai.riichi.model_packages import library_path
from miai.riichi.tables import play_table, shuffled_wall

RULES = TABLES[4]


def rare_action(rng: np.random.Generator, ids: list[int], choice: int) -> int:
    """Chaos play: take the rare rules paths wherever they are legal (nine terminals, every kan, many calls and
    riichis), so that the table's handling of them is replayed too."""

    if Action.KYUUSHU in ids:
        return Action.KYUUSHU
    if choice in (Action.RON, Action.TSUMO):
        return choice
    kans = [index for index in ids if Action.is_selfkan(index) or index == Action.OPEN_KAN]
    if kans and rng.random() < 0.9:
        return int(kans[int(rng.integers(0, len(kans)))])
    if Action.RIICHI in ids and rng.random() < 0.8:
        return Action.RIICHI
    calls = [index for index in ids if Action.PON <= index <= Action.CHI_R_RED and index != Action.OPEN_KAN]
    if calls and rng.random() < 0.4:
        return int(calls[int(rng.integers(0, len(calls)))])
    return choice


def play_game(model: MikiriModel, rng: np.random.Generator, *, length: str, bot: str, explore: float, chaos: bool = False) -> dict:
    wall = shuffled_wall(RULES, rng.permutation)
    first_dealer = int(rng.integers(0, 4))
    names = [f"P{seat}" for seat in range(4)]
    table = MahjongLiveTable.dealt(wall, first_dealer = first_dealer, length = length)
    east = length == "east"
    seats = [model.simulation_seat(seat = seat, east = east, bot = bot) for seat in range(4)]
    events = table.opening(names)
    for seat in seats:
        seat.feed(events)
    record = dict(length = length, bot = bot, first_dealer = first_dealer, names = names, walls = [wall],
                  opening = list(events), steps = [], replies = [])
    over = False
    while not over:
        deciding = table.deciding()
        options = {seat: table.options(seat) for seat in deciding}
        ids = {seat: [table.action_of(seat, option) for option in options[seat]] for seat in deciding}
        riichi = {seat: table.riichi_discards(seat) for seat in deciding}
        declaring = {seat: bool(table.declaring(seat)) for seat in deciding}
        actions, bot_actions = {}, {}
        for seat in deciding:
            try:
                choice = seats[seat].choose(declaring = declaring[seat])
            except (StopIteration, RuntimeError):
                if not chaos:
                    raise
                choice = None  # a bot made to declare has no discard of its own for it
            bot_actions[seat] = choice
            if chaos:
                if choice not in ids[seat]:
                    choice = int(ids[seat][int(rng.integers(0, len(ids[seat])))])
                if not declaring[seat]:
                    choice = rare_action(rng, ids[seat], choice)
                actions[seat] = choice
                continue
            if choice not in ids[seat]:
                raise RuntimeError(f"Bot seat {seat} chose {choice}, not among {ids[seat]}.")
            # Occasional exploration reaches rare rules paths (kans, abortive draws, odd calls), never while declaring
            # and never instead of a win, a riichi or a pass the bot wanted.
            safe = choice < Action.TSUMOGIRI + 1 or choice >= Action.PON
            if explore and not declaring[seat] and safe and rng.random() < explore and choice not in (Action.RON, Action.TSUMO):
                pool = [index for index in ids[seat] if index not in (Action.RIICHI,)]
                choice = int(pool[int(rng.integers(0, len(pool)))])
            actions[seat] = choice
        played, over = play_table(table, actions)
        step = dict(deciding = deciding, options = {str(seat): options[seat] for seat in deciding},
                    ids = {str(seat): ids[seat] for seat in deciding},
                    riichi_discards = {str(seat): riichi[seat] for seat in deciding},
                    declaring = {str(seat): declaring[seat] for seat in deciding},
                    bot = {str(seat): bot_actions[seat] for seat in deciding},
                    actions = {str(seat): actions[seat] for seat in deciding}, events = list(played), over = over, deal = None)
        if table.dealing:
            wall = shuffled_wall(RULES, rng.permutation)
            dealt = table.deal(wall)
            record["walls"].append(wall)
            step["deal"] = dict(wall = wall, events = list(dealt))
            played = [*played, *dealt]
        record["steps"].append(step)
        events.extend(played)
        for seat in seats:
            seat.feed(played)
    for seat in seats:
        seat.close()
    record["events"] = events
    record["results"] = hand_results(events)
    record["tenhou6"] = tenhou6_log(events, names = names, east = east)
    return record


def main() -> None:
    parser = argparse.ArgumentParser(description = __doc__)
    parser.add_argument("--out", type = Path, required = True)
    parser.add_argument("--models", type = Path, default = Path(__file__).resolve().parents[2] / "models")
    parser.add_argument("--games", type = int, default = 6)
    parser.add_argument("--seed", type = int, default = 20261229)
    parser.add_argument("--explore", type = float, default = 0.04)
    parser.add_argument("--chaos", action = "store_true", help = "play the rare rules paths wherever they are legal")
    parser.add_argument("--prefix", default = "game")
    args = parser.parse_args()
    args.out.mkdir(parents = True, exist_ok = True)
    library = MikiriLibrary(library_path(dict(mikiri_library = MIKIRI)))
    model = MikiriModel.load(args.models / "riichi-4p-2613.safetensors", library = library, with_outcome = "available")
    rng = np.random.default_rng(args.seed)
    plans = [("east", "C", 0.0), ("south", "C", args.explore), ("east", "A", args.explore), ("single", "B", 0.0),
             ("south", "B", 2 * args.explore), ("east", "C", 4 * args.explore)]
    for index in range(args.games):
        length, bot, explore = plans[index % len(plans)]
        began = time.monotonic()
        record = play_game(model, rng, length = length, bot = bot, explore = explore, chaos = args.chaos)
        path = args.out / f"{args.prefix}{index:02d}.json.gz"
        with gzip.open(path, "wt", encoding = "utf-8") as handle:
            json.dump(record, handle, ensure_ascii = False, separators = (",", ":"))
        hands = sum(event["type"] == "end_kyoku" for event in record["events"])
        print(f"{path.name}: {length} bot {bot} explore {explore:.2f}: {len(record['steps'])} steps, {hands} hands, "
              f"{len(record['events'])} events, {time.monotonic() - began:.1f} s", flush = True)
    model.close()


if __name__ == "__main__":
    main()
