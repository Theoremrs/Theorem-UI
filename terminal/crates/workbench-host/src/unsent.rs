//! Messages typed and not sent, in the saved layout.
//!
//! A pane keeps the message it shows in its own saved state. Those no pane
//! shows are kept beside the panes, by the key their conversation's draft has.

use std::collections::BTreeMap;

use serde_json::Value;
use theorem_workbench_composer::Draft;

pub type Unsent = BTreeMap<String, Value>;

const BESIDE: &str = "unsent";

/// Visits the draft of every pane that shows a conversation.
fn in_panes(layout: &mut Value, visit: &mut impl FnMut(String, &mut Value)) {
    match layout {
        Value::Object(fields) => {
            if let Some(key) = fields.get("draftKey").and_then(Value::as_str) {
                let key = key.to_owned();
                if let Some(draft) = fields.get_mut("draft") {
                    visit(key, draft);
                }
                return;
            }
            fields.values_mut().for_each(|value| in_panes(value, visit));
        }
        Value::Array(items) => items.iter_mut().for_each(|value| in_panes(value, visit)),
        _ => {}
    }
}

fn says_something(draft: &Value) -> bool {
    let text = draft.as_str().or_else(|| draft["text"].as_str());
    text.is_some_and(|text| !text.is_empty()) || draft["editing"].as_str().is_some()
}

/// Adds a message to `all`. Where there is another for the same conversation,
/// that one is the older, and the words of both stay.
pub fn add(all: &mut Unsent, key: String, message: Value) {
    let both = match (all.remove(&key), Draft::read(&message)) {
        (Some(prev), Some(newer)) => match Draft::read(&prev) {
            Some(older) => {
                let mut merged = newer.under(older).serialize();
                if merged["editing"].is_string()
                    && let Some(id) = message["editingMessageId"]
                        .as_str()
                        .or_else(|| prev["editingMessageId"].as_str())
                {
                    merged["editingMessageId"] = Value::String(id.to_owned());
                }
                merged
            }
            None => message,
        },
        (Some(prev), None) if Draft::read(&prev).is_some() => prev,
        _ => message,
    };
    all.insert(key, both);
}

/// Takes the messages kept beside the panes out of a saved layout, which is
/// then as the shared workbench wrote it.
pub fn take_beside(layout: &mut Value) -> Unsent {
    let beside = layout
        .as_object_mut()
        .and_then(|fields| fields.remove(BESIDE));
    match beside {
        Some(Value::Object(kept)) => kept.into_iter().collect(),
        _ => Unsent::new(),
    }
}

/// Every message in a saved layout, shown or not.
pub fn all(layout: &mut Value) -> Unsent {
    let mut all = take_beside(layout);
    in_panes(layout, &mut |key, draft| {
        if says_something(draft) {
            add(&mut all, key, draft.clone());
        }
    });
    all
}

/// Puts `unsent` beside the panes.
pub fn put_beside(layout: &mut Value, unsent: Unsent) {
    if let (Some(fields), false) = (layout.as_object_mut(), unsent.is_empty()) {
        fields.insert(BESIDE.to_owned(), unsent.into_iter().collect());
    }
}

/// Makes `unsent` the messages of a saved layout whose panes stay as they are:
/// in the pane that shows the conversation, or beside the panes.
pub fn replace(layout: &mut Value, mut unsent: Unsent) {
    take_beside(layout);
    in_panes(layout, &mut |key, draft| match unsent.remove(&key) {
        Some(message) => *draft = message,
        None if says_something(draft) => *draft = Value::Null,
        None => {}
    });
    put_beside(layout, unsent);
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn layout() -> Value {
        json!({"dock": {"groups": {"2": {"tabs": [
            {"view_state": {"draftKey": "one", "draft": {"text": "half a thought"}}},
            {"view_state": {"draftKey": "two", "draft": {"text": ""}}},
            {"view_state": {"scroll": 3}},
        ]}}}})
    }

    #[test]
    fn every_message_is_found_and_those_beside_the_panes_are_taken_out() {
        let mut saved = layout();
        put_beside(
            &mut saved,
            [("three".to_owned(), json!({"text": "later"}))].into(),
        );
        assert_ne!(saved, layout());
        let found = all(&mut saved);
        assert_eq!(found.keys().collect::<Vec<_>>(), ["one", "three"]);
        assert_eq!(found["one"]["text"], "half a thought");
        assert_eq!(saved, layout(), "as the shared workbench wrote it");
        assert_eq!(all(&mut saved).len(), 1);
    }

    #[test]
    fn two_messages_for_one_conversation_are_both_found() {
        let mut saved = layout();
        let tabs = &mut saved["dock"]["groups"]["2"]["tabs"];
        tabs[1]["view_state"]["draftKey"] = json!("one");
        tabs[1]["view_state"]["draft"]["text"] = json!("and another");
        let beside = [("one".to_owned(), json!({"text": "from before"}))];
        put_beside(&mut saved, beside.into());
        let found = all(&mut saved);
        assert_eq!(found.len(), 1);
        assert_eq!(
            found["one"]["text"],
            "from before\n\nhalf a thought\n\nand another"
        );
    }

    #[test]
    fn a_layout_with_nothing_unsent_stays_as_it_is() {
        let mut saved = layout();
        put_beside(&mut saved, Unsent::new());
        assert_eq!(saved, layout());
    }

    #[test]
    fn what_replaces_the_messages_goes_where_its_conversation_is_shown() {
        let mut saved = layout();
        let message = |text: &str| json!({"text": text});
        replace(
            &mut saved,
            [
                ("two".to_owned(), message("second")),
                ("three".to_owned(), message("third")),
            ]
            .into(),
        );
        let tabs = &saved["dock"]["groups"]["2"]["tabs"];
        assert_eq!(tabs[0]["view_state"]["draft"], Value::Null);
        assert_eq!(tabs[1]["view_state"]["draft"], message("second"));
        assert_eq!(saved["unsent"], json!({"three": message("third")}));
    }

    #[test]
    fn a_malformed_message_does_not_drop_an_older_draft() {
        let mut kept = Unsent::new();
        let valid = json!({"text": "keep me", "anchor": 7, "caret": 7, "references": []});
        add(&mut kept, "one".to_owned(), valid.clone());
        add(&mut kept, "one".to_owned(), Value::Null);
        add(&mut kept, "one".to_owned(), json!(42));
        assert_eq!(kept.get("one"), Some(&valid));
    }

    #[test]
    fn an_in_progress_edit_keeps_its_message_id_even_when_cleared() {
        let mut saved = layout();
        let tabs = &mut saved["dock"]["groups"]["2"]["tabs"];
        tabs[1]["view_state"]["draft"] = json!({
            "text": "",
            "anchor": 0,
            "caret": 0,
            "references": [],
            "editing": "original",
            "editingMessageId": "u1",
        });
        let found = all(&mut saved);
        assert_eq!(found["two"]["editing"], "original");
        assert_eq!(found["two"]["editingMessageId"], "u1");
    }
}
