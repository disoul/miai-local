//! A four-player Riichi table for the browser.
//!
//! Mirrors the slice of RiichiEnv's Python `RiichiEnv` class that Miai Riichi Viewer's
//! `MahjongLiveTable` drives, over the unchanged `riichienv-core` state machine with
//! Tenhou rules. Complex values cross the boundary as JSON strings.

use std::collections::HashMap;

use riichienv_core::action::Action;
use riichienv_core::rule::GameRule;
use riichienv_core::state::GameState;
use riichienv_core::state::legal_actions::GameStateLegalActions;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Table {
    state: GameState,
}

fn fail(message: impl Into<String>) -> JsValue {
    JsValue::from_str(&message.into())
}

#[wasm_bindgen]
impl Table {
    /// `game_mode`: 0 one hand, 1 East only, 2 East and South. The seed only names the
    /// deals the engine makes on its own, which the caller always replaces with its wall.
    #[wasm_bindgen(constructor)]
    pub fn new(game_mode: u8, seed: u32) -> Result<Table, JsValue> {
        if game_mode > 2 {
            return Err(fail("Only four-player game modes 0, 1 and 2 are supported."));
        }
        Ok(Table {
            state: GameState::new(game_mode, false, Some(seed as u64), 0, GameRule::default_tenhou()),
        })
    }

    /// Start a game at the given hand from `wall` (136 physical tile ids, in RiichiEnv's reset order).
    pub fn reset(
        &mut self,
        oya: u8,
        wall: &[u8],
        round_wind: u8,
        scores: &[i32],
        honba: u8,
        kyotaku: u32,
    ) -> Result<(), JsValue> {
        if wall.len() != 136 {
            return Err(fail("A wall holds 136 tiles."));
        }
        if scores.len() != 4 {
            return Err(fail("A table has four scores."));
        }
        if oya > 3 {
            return Err(fail("Not a dealer seat."));
        }
        self.state.wall.hand_index = 0;
        self.state.reset();
        self.state._initialize_round(
            oya,
            round_wind,
            honba,
            kyotaku,
            Some(wall.to_vec()),
            Some(scores.to_vec()),
        );
        Ok(())
    }

    pub fn fork(&self) -> Table {
        Table { state: self.state.clone() }
    }

    /// The seat's legal actions as a JSON array.
    pub fn legal_actions(&self, seat: u8) -> Result<String, JsValue> {
        if seat > 3 {
            return Err(fail("Not a seat."));
        }
        serde_json::to_string(&self.state._get_legal_actions_internal(seat)).map_err(|e| fail(e.to_string()))
    }

    /// One action as its MJAI reaction (a JSON object).
    pub fn action_mjai(action: &str) -> Result<String, JsValue> {
        let action: Action = serde_json::from_str(action).map_err(|e| fail(e.to_string()))?;
        Ok(action.to_mjai())
    }

    /// Advance with `{"seat": action}` for exactly the deciding seats.
    pub fn step(&mut self, actions: &str) -> Result<(), JsValue> {
        let parsed: HashMap<String, Action> = serde_json::from_str(actions).map_err(|e| fail(e.to_string()))?;
        let mut native = HashMap::new();
        for (seat, action) in parsed {
            let seat: u8 = seat.parse().map_err(|_| fail("Not a seat."))?;
            native.insert(seat, action);
        }
        self.state.step(&native);
        match &self.state.last_error {
            Some(error) => Err(fail(error.clone())),
            None => Ok(()),
        }
    }

    pub fn log_len(&self) -> usize {
        self.state.mjai_log.len()
    }

    /// The MJAI events from position `at` on, as a JSON array.
    pub fn log_from(&self, at: usize) -> String {
        let rows = &self.state.mjai_log[at.min(self.state.mjai_log.len())..];
        format!("[{}]", rows.join(","))
    }

    pub fn done(&self) -> bool {
        self.state.is_done
    }

    pub fn is_tenpai(&mut self, seat: u8) -> Result<bool, JsValue> {
        if seat > 3 {
            return Err(fail("Not a seat."));
        }
        Ok(self.state.get_observation(seat).is_tenpai)
    }

    /// Everything else the table host reads, in one JSON object.
    pub fn view(&self) -> String {
        let s = &self.state;
        let scores: Vec<i32> = s.players.iter().map(|p| p.score).collect();
        let mut order: Vec<usize> = (0..4).collect();
        order.sort_by(|&a, &b| scores[b].cmp(&scores[a]).then(a.cmp(&b)));
        let mut ranks = vec![0usize; 4];
        for (rank, &seat) in order.iter().enumerate() {
            ranks[seat] = rank + 1;
        }
        let wins: serde_json::Map<String, Value> = s
            .win_results
            .iter()
            .map(|(seat, win)| {
                let yaku: Vec<Value> = win
                    .yaku
                    .iter()
                    .filter_map(|&id| riichienv_core::yaku::get_yaku_by_id(id))
                    .map(|entry| json!({"id": entry.id, "tenhou_id": entry.tenhou_id}))
                    .collect();
                (
                    seat.to_string(),
                    json!({
                        "yakuman": win.yakuman,
                        "han": win.han,
                        "fu": win.fu,
                        "ron_agari": win.ron_agari,
                        "tsumo_agari_oya": win.tsumo_agari_oya,
                        "tsumo_agari_ko": win.tsumo_agari_ko,
                        "pao_payer": win.pao_payer,
                        "yaku": yaku,
                    }),
                )
            })
            .collect();
        json!({
            "done": s.is_done,
            "game_mode": s.game_mode,
            "current_player": s.current_player,
            "active_players": s.active_players,
            "hands": s.players.iter().map(|p| p.hand.clone()).collect::<Vec<_>>(),
            "melds": s.players.iter().map(|p| p.melds.clone()).collect::<Vec<_>>(),
            "wall": s.wall.tiles,
            "dora_indicators": s.wall.dora_indicators,
            "pending_kan_dora_count": s.wall.pending_kan_dora_count,
            "drawn_tile": s.drawn_tile,
            "last_discard": s.last_discard,
            "scores": scores,
            "ranks": ranks,
            "riichi_sticks": s.riichi_sticks,
            "riichi_stage": s.players.iter().map(|p| p.riichi_stage).collect::<Vec<_>>(),
            "riichi_declared": s.players.iter().map(|p| p.riichi_declared).collect::<Vec<_>>(),
            "oya": s.oya,
            "honba": s.honba,
            "round_wind": s.round_wind,
            "win_results": Value::Object(wins),
        })
        .to_string()
    }
}
