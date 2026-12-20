//! Keys, text, the pointer, and the actions they start.

use keybinds::{Key, KeyInput, Mods};
use ratatui::layout::Rect;
use theorem_workbench_core::effect::ReconcileKeep;
use theorem_workbench_core::{Button, Ctx, ExternalProgram, OpenTarget, PanelPointer, PointerKind};
use theorem_workbench_text::{EditError, EditSession, LocalEdit, Resolution};

use super::language::LIST_ROWS;
use super::{Clip, EditorPanel, Phase, Tone};
use crate::actions::Choice;
use crate::compare::{Compare, Sides};
use crate::field::{self, Event, Field};
use crate::widget::{Clipboard, Reaction};

/// The chord a key is, when it is one. Alt and a letter belong to the editor
/// only for the letters it uses: any other Alt combination is the widget's.
fn chord(key: &KeyInput) -> Option<Choice> {
    let mods = key.mods();
    let command = mods.intersects(Mods::CTRL | Mods::CMD);
    let alt = mods.contains(Mods::ALT);
    // Mod and Alt together is the workbench's own chord space, and on some
    // layouts the way to type a character: not ours either way.
    if command && alt {
        return None;
    }
    match key.key() {
        Key::Char(c) if command => match c.to_ascii_lowercase() {
            's' => Some(Choice::Save),
            'f' => Some(Choice::Find),
            'h' => Some(Choice::FindReplace),
            ' ' => Some(Choice::Complete),
            _ => None,
        },
        Key::F3 if mods.contains(Mods::SHIFT) => Some(Choice::FindPrevious),
        Key::F12 if mods.contains(Mods::SHIFT) => Some(Choice::References),
        Key::F12 => Some(Choice::Definition),
        Key::F3 => Some(Choice::FindNext),
        Key::F2 => Some(Choice::Rename),
        Key::Char(c) if alt && c.is_ascii_alphabetic() => match c.to_ascii_lowercase() {
            'f' if c == 'F' || mods.contains(Mods::SHIFT) => Some(Choice::Format),
            'a' => Some(Choice::ApplyPlan),
            'h' => Some(Choice::Hover),
            'x' => Some(Choice::Check),
            'm' => Some(Choice::KeepMine),
            't' => Some(Choice::TakeTheirs),
            'b' => Some(Choice::KeepBoth),
            'y' => Some(Choice::CopyMine),
            'j' => Some(Choice::KeepRecovered),
            'g' => Some(Choice::DiscardRecovered),
            'r' => Some(Choice::Resend),
            'c' => Some(Choice::Compare),
            'd' => Some(Choice::KeepDisk),
            'k' => Some(Choice::KeepAuthority),
            'q' => Some(Choice::AddSelection),
            'v' => Some(Choice::History),
            _ => None,
        },
        _ => None,
    }
}

/// What a chord the editor handles itself does: a choice, or the one change to
/// the find bar that has no choice of its own.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Command {
    Choose(Choice),
    ToggleCase,
}

impl EditorPanel {
    /// The command a key is in the state the editor is in, for `on_key` to do
    /// and `takes_chord` to ask. The modals take every key first: while the
    /// editor is not showing a document, a name is typed, or the rename name
    /// is open, Alt and a letter is a typed character or nothing.
    pub(super) fn command(&self, key: &KeyInput) -> Option<Command> {
        let d = self.doc()?;
        if self.naming.is_some() || d.rename.is_some() {
            return None;
        }
        if d.history.is_some() {
            // The drawer's keys are its own; only the one that closes it is a chord.
            return (chord(key) == Some(Choice::History))
                .then_some(Command::Choose(Choice::History));
        }
        if d.compare.is_some() {
            // What settles the file, and the save, which says why it cannot.
            let settles = |c: &Choice| {
                matches!(
                    c,
                    Choice::Compare | Choice::KeepDisk | Choice::KeepAuthority | Choice::Save
                )
            };
            return chord(key).filter(settles).map(Command::Choose);
        }
        if d.find.is_open()
            && key.mods().contains(Mods::ALT)
            && matches!(key.key(), Key::Char('c' | 'C'))
        {
            return Some(Command::ToggleCase);
        }
        if let Some(choice) = chord(key) {
            // The same key answers the question that is asked.
            let discards = d.discarding && choice == Choice::DiscardRecovered;
            return Some(Command::Choose(if discards {
                Choice::RevertConfirm
            } else {
                choice
            }));
        }
        None
    }

    /// Whether Option and this key is a command here and now. A chord the
    /// editor would only refuse ("There is no held text.") is left to be
    /// typed, so Option+T is a dagger until there is a conflict to settle.
    pub(super) fn takes_chord(&self, key: &KeyInput) -> bool {
        match self.command(key) {
            Some(Command::Choose(choice)) => self.unavailable(choice).is_none(),
            Some(Command::ToggleCase) => true,
            None => false,
        }
    }

    /// Whether typing is held for the document being asked for: a file is named and its text has
    /// not arrived yet (not yet asked, or asked and unanswered). A failed open holds nothing.
    fn holds_typing(&self) -> bool {
        matches!(self.phase, Phase::Waiting | Phase::Opening)
            && !self.path.is_empty()
            && self.initial_read_only.is_none()
    }

    pub(super) fn on_key(&mut self, key: KeyInput, cx: &mut Ctx) {
        if !matches!(self.phase, Phase::Ready(_)) {
            if self.naming_idle() {
                self.naming_key(&key, cx);
                return;
            }
            if let Key::Char(c) = key.key()
                && !key.mods().intersects(Mods::CTRL | Mods::CMD | Mods::ALT)
                && self.holds_typing()
            {
                self.typed_ahead.push(c);
                return;
            }
            match key.key() {
                Key::Enter if self.elsewhere() => self.choose(Choice::OpenElsewhere, cx),
                Key::Enter => self.choose(Choice::Retry, cx),
                Key::Esc => self.choose(Choice::Close, cx),
                _ => {}
            }
            return;
        }

        // The name of a new page is modal like the rename name.
        if self.naming.is_some() && self.naming_key(&key, cx) {
            return;
        }

        // The history drawer takes every key: nothing typed reaches the text.
        if self.history_open() {
            self.history_key(&key, cx);
            return;
        }

        // So does the file beside the text.
        if self.comparing() {
            match self.command(&key) {
                Some(Command::Choose(choice)) => self.choose(choice, cx),
                _ if key.key() == Key::Esc => self.choose(Choice::Dismiss, cx),
                _ => self.in_compare(|view, sides, area| view.key(&key, sides, area)),
            }
            return;
        }

        if self.popup_key(&key, cx) {
            return;
        }

        // The rename name is modal: everything goes to it until it ends.
        if let Some(d) = self.doc_mut()
            && let Some(field) = d.rename.as_mut()
        {
            match field::press(field, &key) {
                Event::Enter => {
                    let name = field.value().trim().to_owned();
                    d.rename = None;
                    if !name.is_empty() {
                        self.send_rename(name, cx);
                    }
                }
                Event::Escape => d.rename = None,
                Event::Clipboard(what) => self.field_clipboard(what, cx),
                Event::Edited | Event::Ignored => {}
            }
            return;
        }

        match self.command(&key) {
            Some(Command::Choose(choice)) => {
                self.choose(choice, cx);
                return;
            }
            Some(Command::ToggleCase) => {
                if let Some(d) = self.doc_mut() {
                    d.find.toggle_case();
                }
                return;
            }
            None => {}
        }

        let Some(d) = self.doc_mut() else { return };
        let mods = key.mods();

        if d.in_find && d.find.is_replacing() {
            if mods.contains(Mods::ALT) && key.key() == Key::Enter {
                self.choose(Choice::ReplaceAll, cx);
                return;
            }
            if key.key() == Key::Tab {
                d.in_replace = !d.in_replace;
                return;
            }
            if d.in_replace {
                match field::press(&mut d.find.replacement, &key) {
                    Event::Enter => self.choose(Choice::Replace, cx),
                    Event::Clipboard(what) => self.field_clipboard(what, cx),
                    Event::Escape => {
                        d.find.close();
                        d.in_find = false;
                        d.in_replace = false;
                    }
                    Event::Edited | Event::Ignored => {}
                }
                return;
            }
        }

        if d.in_find {
            match field::press(&mut d.find.field, &key) {
                Event::Enter => {
                    let forward = !mods.contains(Mods::SHIFT);
                    self.choose(
                        if forward {
                            Choice::FindNext
                        } else {
                            Choice::FindPrevious
                        },
                        cx,
                    );
                    return;
                }
                Event::Escape => {
                    d.find.close();
                    d.in_find = false;
                    d.in_replace = false;
                    return;
                }
                Event::Edited => {
                    self.land_on_first_match();
                    return;
                }
                Event::Clipboard(what) => {
                    self.field_clipboard(what, cx);
                    return;
                }
                Event::Ignored => {}
            }
        }

        if key.key() == Key::Esc {
            // The same Esc that puts away what was just said does not also
            // drop the text that was kept.
            if let Some(d) = self.doc_mut()
                && d.sync.recoverable.is_some()
                && d.notice.take().is_some()
            {
                return;
            }
            self.choose(Choice::Dismiss, cx);
            return;
        }

        let Some(d) = self.doc_mut() else { return };
        let reaction = d.view.key(&mut d.session, &key);
        if let Some(c) = self.settle(reaction) {
            self.clipboard(c, cx);
        }
    }

    fn reconcile(&mut self, keep: ReconcileKeep) {
        if let Some(d) = self.doc_mut() {
            d.sync.want_reconcile(keep);
        }
    }

    /// Whether the file on disk is shown in the place of the text.
    fn comparing(&self) -> bool {
        self.doc().is_some_and(|d| d.compare.is_some())
    }

    /// Whether something is shown in the place of the text.
    fn covered(&self) -> bool {
        self.doc().is_some_and(super::Doc::covered)
    }

    /// Move the comparison, over the cells and the two texts it shows.
    fn in_compare(&mut self, go: impl FnOnce(&mut Compare, Sides, Rect)) {
        let area = Rect::new(0, 0, self.body.0, self.body.1);
        let Some(shown) = self.frame(area).map(|f| f.text) else {
            return;
        };
        let Some(d) = self.doc_mut() else { return };
        let mine = d.session.text();
        let disk = d.sync.disk.as_ref().and_then(|k| k.text.as_deref());
        if let (Some(view), Some(disk)) = (d.compare.as_mut(), disk) {
            go(view, Sides { disk, mine: &mine }, shown);
        }
    }

    pub(super) fn on_text(&mut self, text: &str) {
        if self.naming_text(text) || self.covered() {
            return;
        }
        if self.holds_typing() {
            self.typed_ahead.push_str(text);
            return;
        }
        let Some(d) = self.doc_mut() else { return };
        d.popup = None;
        d.followed = None;
        if d.in_find && d.in_replace {
            field::typed(&mut d.find.replacement, text);
            return;
        }
        if let Some(field) = d.rename.as_mut() {
            field::typed(field, text);
            return;
        }
        if d.in_find {
            field::typed(&mut d.find.field, text);
            self.land_on_first_match();
            return;
        }
        let reaction = d.view.text(&mut d.session, text);
        self.settle(reaction);
    }

    pub(super) fn on_paste(&mut self, text: &str) {
        if self.naming_text(text) || self.covered() {
            return;
        }
        let Some(d) = self.doc_mut() else { return };
        d.popup = None;
        d.followed = None;
        if d.in_find && d.in_replace {
            field::typed(&mut d.find.replacement, text.lines().next().unwrap_or(""));
            return;
        }
        if let Some(field) = d.rename.as_mut() {
            field::typed(field, text.lines().next().unwrap_or(""));
            return;
        }
        if d.in_find {
            field::typed(&mut d.find.field, text.lines().next().unwrap_or(""));
            self.land_on_first_match();
            return;
        }
        let reaction = d.view.paste(&mut d.session, text);
        self.settle(reaction);
    }

    /// What an input did, in the panel's terms. A clipboard request comes back
    /// for the caller, which has the context to send it.
    fn settle(&mut self, reaction: Reaction) -> Option<Clipboard> {
        let Reaction {
            edited,
            error,
            clipboard,
            ..
        } = reaction;
        if edited && let Some(d) = self.doc_mut() {
            d.touch();
        }
        if let Some(e) = error {
            let note = self.edit_error(&e);
            self.say(note, Tone::Warn);
        }
        clipboard
    }

    pub(super) fn edit_error(&self, error: &EditError) -> String {
        match error {
            EditError::ReadOnly => {
                let why = self
                    .doc()
                    .and_then(|d| d.sync.read_only.clone())
                    .unwrap_or_else(|| "the owner does not allow edits here".to_owned());
                format!("Read-only: {why}")
            }
            other => other.to_string(),
        }
    }

    /// While the query is typed, the selection follows the first match at or
    /// after where it started.
    fn land_on_first_match(&mut self) {
        let Some(d) = self.doc_mut() else { return };
        let version = d.version;
        d.find.refresh(&d.session, version);
        let from = d.session.selection().map_or(d.session.cursor(), |s| s.0);
        if let Some((a, b)) = d.find.first_from(from) {
            d.session.set_selection(a, b);
            d.view.reveal(&mut d.session);
        }
    }

    // ---- pointer ----------------------------------------------------------

    pub(super) fn on_pointer(&mut self, p: PanelPointer, cx: &mut Ctx) {
        let area = Rect::new(0, 0, self.body.0, self.body.1);
        if !matches!(self.phase, Phase::Ready(_)) {
            if matches!(p.kind, PointerKind::Down(Button::Left))
                && let Some(choice) = self.message_button_at(area, p.x, p.y)
            {
                self.choose(choice, cx);
            }
            return;
        }
        let Some(frame) = self.frame(area) else {
            return;
        };
        let inside = |r: Rect| {
            p.x >= i32::from(r.x)
                && p.x < i32::from(r.x + r.width)
                && p.y >= i32::from(r.y)
                && p.y < i32::from(r.y + r.height)
        };
        let to_text = PanelPointer {
            x: p.x - i32::from(frame.text.x),
            y: p.y - i32::from(frame.text.y),
            ..p
        };
        if self.history_open() {
            if matches!(p.kind, PointerKind::Down(Button::Left)) && frame.strip.is_some_and(inside)
            {
                if let Some(choice) = self.strip_button_at(&frame, p.x, p.y) {
                    self.choose(choice, cx);
                }
            } else {
                self.history_pointer(&p);
            }
            return;
        }
        if self.comparing() {
            match p.kind {
                PointerKind::Down(Button::Left) if frame.strip.is_some_and(inside) => {
                    if let Some(choice) = self.strip_button_at(&frame, p.x, p.y) {
                        self.choose(choice, cx);
                    }
                }
                PointerKind::Wheel { dy, .. } if inside(frame.text) => {
                    let by = isize::from(dy.signum()) * 3;
                    self.in_compare(|view, sides, area| view.scroll_by(by, sides, area));
                }
                _ => {}
            }
            return;
        }
        let find_button = self.find_button_at(&frame, p.x, p.y);
        let Some(d) = self.doc_mut() else { return };
        // A popup is over the text: its rows take the pointer first.
        if let Some(popup) = d.popup.as_mut() {
            let caret = d.view.caret_cell(&d.session, frame.text);
            let place = super::chrome::popup_place(popup, caret, frame.text);
            let over = place.filter(|(r, _)| inside(*r));
            match (p.kind, over) {
                (PointerKind::Wheel { dy, .. }, Some(_)) => {
                    popup.scroll(isize::from(dy.signum()) * 3, usize::from(frame.text.height));
                    return;
                }
                (PointerKind::Down(Button::Left), Some((r, first))) => {
                    if popup.selected().is_some() {
                        popup.select(first + usize::try_from(p.y - i32::from(r.y)).unwrap_or(0));
                        self.accept_popup(cx);
                    }
                    return;
                }
                // A press anywhere else puts the popup away and goes on.
                (PointerKind::Down(_), None) => d.popup = None,
                _ => {}
            }
        }
        match p.kind {
            PointerKind::Down(Button::Left) => {
                if frame.find.is_some_and(inside) {
                    if let Some(choice) = find_button {
                        self.choose(choice, cx);
                        return;
                    }
                    d.in_find = true;
                    d.in_replace =
                        d.find.is_replacing() && frame.find.is_some_and(|r| p.y > i32::from(r.y));
                } else if frame.strip.is_some_and(inside) {
                    if let Some(choice) = self.strip_button_at(&frame, p.x, p.y) {
                        self.choose(choice, cx);
                    }
                } else if inside(frame.text) {
                    d.in_find = false;
                    d.followed = None;
                    let reaction = d.view.pointer(&mut d.session, to_text);
                    self.settle(reaction);
                }
            }
            PointerKind::Wheel { .. } => {
                if inside(frame.text) {
                    d.view.pointer(&mut d.session, to_text);
                }
            }
            // A drag is the widget's while the press is held, wherever the
            // pointer is; with no drag a move is nobody's.
            PointerKind::Move | PointerKind::Up(_) => {
                if d.view.dragging() {
                    d.view.pointer(&mut d.session, to_text);
                }
            }
            PointerKind::Down(_) => {}
        }
    }

    // ---- choices ----------------------------------------------------------

    pub(super) fn choose(&mut self, choice: Choice, cx: &mut Ctx) {
        if !matches!(self.phase, Phase::Ready(_)) {
            match choice {
                Choice::Retry if self.can_retry() => {
                    self.phase = Phase::Waiting;
                    self.tick(cx);
                }
                Choice::Create => {
                    if self.naming.is_none() {
                        self.begin_naming();
                    }
                    self.submit_naming(cx);
                }
                Choice::OpenElsewhere if self.elsewhere() => cx.lend(ExternalProgram::System),
                Choice::Close => cx.close_self(),
                _ => {}
            }
            return;
        }
        if choice == Choice::Close {
            cx.close_self();
            return;
        }
        if choice == Choice::Create {
            if self.naming.is_none() {
                self.begin_naming();
            } else {
                self.submit_naming(cx);
            }
            return;
        }
        if let Some(reason) = self.unavailable(choice) {
            // Esc on a clean editor is not a request.
            if choice != Choice::Dismiss {
                let title = choice.descriptor().title;
                self.say(format!("{title}: {reason}"), Tone::Warn);
            }
            return;
        }
        // Why it could not be done a moment ago is over once it can.
        let refused = format!("{}: ", choice.descriptor().title);
        if let Some(d) = self.doc_mut() {
            d.notice.take_if(|n| n.text.starts_with(&refused));
        }
        // What acts on the text brings the text back.
        if matches!(
            choice,
            Choice::Undo
                | Choice::Redo
                | Choice::Find
                | Choice::FindNext
                | Choice::FindPrevious
                | Choice::FindReplace
                | Choice::Replace
                | Choice::ReplaceAll
                | Choice::Rename
                | Choice::History
        ) && let Some(d) = self.doc_mut()
        {
            d.compare = None;
        }
        match choice {
            Choice::Save => self.save(),
            Choice::Undo => self.local(|s| s.undo()),
            Choice::Redo => self.local(|s| s.redo()),
            Choice::Find => {
                if let Some(d) = self.doc_mut() {
                    let seed = d.session.selected_text();
                    d.find.open(seed);
                    d.in_find = true;
                    let version = d.version;
                    d.find.refresh(&d.session, version);
                }
            }
            Choice::FindReplace => {
                if let Some(d) = self.doc_mut() {
                    let seed = d.session.selected_text();
                    d.find.open_replacing(seed);
                    d.in_find = true;
                    d.in_replace = false;
                    let version = d.version;
                    d.find.refresh(&d.session, version);
                }
            }
            Choice::Replace => self.replace(false),
            Choice::ReplaceAll => self.replace(true),
            Choice::Hover | Choice::Complete | Choice::Definition | Choice::References => {
                self.ask(choice, cx);
            }
            Choice::Check => self.check(cx, true),
            Choice::FindNext => self.step(true),
            Choice::FindPrevious => self.step(false),
            Choice::Rename => {
                if let Some(d) = self.doc_mut() {
                    let seed = d.view.seed(&d.session).unwrap_or_default();
                    d.rename = Some(Field::new(&seed));
                }
            }
            Choice::Format => self.send_format(cx),
            Choice::ApplyPlan => self.apply_plan(cx),
            Choice::KeepMine => self.resolve(Resolution::KeepMine, cx),
            // Recovered edits that were not placed are chosen about with the
            // conflict's words, and settled as recovered ones.
            Choice::TakeTheirs if self.unplaced() => self.settle_recovered(false, cx),
            Choice::KeepBoth if self.unplaced() => self.settle_recovered(true, cx),
            Choice::TakeTheirs => self.resolve(Resolution::TakeTheirs, cx),
            Choice::KeepBoth => self.resolve(Resolution::KeepBoth, cx),
            Choice::KeepRecovered => self.settle_recovered(true, cx),
            Choice::DiscardRecovered => self.settle_recovered(false, cx),
            Choice::CopyMine | Choice::CopyRecovered => {
                let Some(d) = self.doc() else { return };
                let text = match &d.sync.restored {
                    Some(r) => r.text.clone(),
                    None => d
                        .sync
                        .recoverable
                        .clone()
                        .unwrap_or_else(|| d.session.text()),
                };
                self.write_clipboard(text, Clip::Copy, cx);
            }
            Choice::Resend => {
                if let Some(d) = self.doc_mut()
                    && let Some(u) = d.sync.unknown.take()
                {
                    d.sync.inflight = None;
                    let _ = d.session.requeue(&u.op);
                    d.notice("Sending the edit again under its own id.", Tone::Info);
                }
            }
            Choice::Compare => {
                if let Some(d) = self.doc_mut() {
                    d.history = None;
                    d.popup = None;
                    d.in_find = false;
                    d.in_replace = false;
                    d.compare = match d.compare {
                        Some(_) => None,
                        None => Some(Compare::default()),
                    };
                }
            }
            Choice::KeepDisk => self.reconcile(ReconcileKeep::Disk),
            Choice::KeepAuthority => self.reconcile(ReconcileKeep::Authority),
            Choice::Revert => {
                if let Some(d) = self.doc_mut() {
                    d.discarding = true;
                }
            }
            Choice::RevertConfirm => {
                if let Some(d) = self.doc_mut() {
                    d.discarding = false;
                }
                self.revert(cx);
            }
            Choice::AddSelection => self.add_selection(cx),
            Choice::History if self.history_open() => self.dismiss_history(),
            Choice::History => self.open_history(cx),
            Choice::Restore | Choice::RestoreConfirm if self.restore_refused(choice, cx) => {}
            Choice::Restore => self.ask_restore(),
            Choice::RestoreConfirm => self.send_restore(cx),
            Choice::Dismiss if self.history_open() => self.dismiss_history(),
            Choice::Dismiss => {
                if let Some(d) = self.doc_mut() {
                    if d.compare.is_some() {
                        d.compare = None;
                    } else if d.popup.is_some() {
                        d.popup = None;
                    } else if d.find.is_open() {
                        d.find.close();
                        d.in_find = false;
                        d.in_replace = false;
                    } else if d.discarding {
                        d.discarding = false;
                    } else {
                        d.notice = None;
                        d.sync.recoverable = None;
                        d.plan = None;
                    }
                }
            }
            Choice::OpenView => cx.open(OpenTarget::FileView {
                workspace: self.workspace.clone(),
                path: self.path.clone(),
            }),
            Choice::OpenElsewhere => cx.lend(ExternalProgram::System),
            Choice::Retry | Choice::Close | Choice::Create => {}
        }
    }

    /// Hand what is selected (or the caret's line) to the conversation's
    /// draft. It sends nothing and the keyboard stays here.
    fn add_selection(&mut self, cx: &mut Ctx) {
        let Some(d) = self.doc() else { return };
        cx.refer(crate::place::reference(&self.path, &d.session));
    }

    fn can_retry(&self) -> bool {
        matches!(&self.phase, Phase::Failed(p) if p.can_retry)
    }

    /// Whether the file is for another app, and the host starts one.
    pub(super) fn elsewhere(&self) -> bool {
        self.lends
            && self.pinned.is_none()
            && matches!(&self.phase, Phase::Failed(p) if p.elsewhere)
            && ExternalProgram::System.refuses(&self.path).is_none()
    }

    fn save(&mut self) {
        let Some(d) = self.doc_mut() else { return };
        if d.session.has_pending() {
            // The save is of the revision the owner has accepted; the edits
            // typed so far are not in it until the owner says so.
            d.sync.want_save();
            d.notice(
                "Saving as soon as the owner has accepted the edits.",
                Tone::Info,
            );
        } else {
            // Sent by the pump that follows this message.
            d.sync.want_save();
        }
    }

    /// A local change to the text from outside the widget (undo, redo).
    fn local(&mut self, f: impl FnOnce(&mut EditSession) -> Result<Option<LocalEdit>, EditError>) {
        let Some(d) = self.doc_mut() else { return };
        match f(&mut d.session) {
            Ok(Some(_)) => {
                d.touch();
                d.view.reveal(&mut d.session);
            }
            Ok(None) => {}
            Err(e) => {
                let note = self.edit_error(&e);
                self.say(note, Tone::Warn);
            }
        }
    }

    /// Replace the match the caret is on, or the next one, and land on the
    /// match after it; or every match at once. Either is one ordinary edit, so
    /// one undo takes it back.
    fn replace(&mut self, all: bool) {
        let Some(d) = self.doc_mut() else { return };
        let version = d.version;
        d.find.refresh(&d.session, version);
        let with = d.find.replacement.value().to_owned();
        let ranges = d.find.ranges().to_vec();
        let target = if all {
            ranges.first().zip(ranges.last()).map(|(f, l)| (f.0, l.1))
        } else {
            d.find
                .current(&d.session)
                .map(|i| ranges[i])
                .or_else(|| d.find.first_from(d.session.cursor()))
        };
        let Some((start, end)) = target else {
            d.notice("There are no matches.", Tone::Info);
            return;
        };
        let text = if all {
            let rope = d.session.rope();
            let mut out = String::new();
            let mut at = start;
            for &(a, b) in &ranges {
                out.push_str(&rope.slice(at..a).to_string());
                out.push_str(&with);
                at = b;
            }
            out
        } else {
            with
        };
        d.session.break_undo_group();
        d.session.set_selection(start, end);
        let result = d.session.insert_text(&text);
        d.session.break_undo_group();
        match result {
            Ok(_) => {
                d.touch();
                let version = d.version;
                d.find.refresh(&d.session, version);
                if all {
                    d.notice(
                        format!(
                            "Replaced {} match{}.",
                            ranges.len(),
                            if ranges.len() == 1 { "" } else { "es" }
                        ),
                        Tone::Info,
                    );
                } else if let Some((a, b)) = d.find.first_from(d.session.cursor()) {
                    d.session.set_selection(a, b);
                }
                d.view.reveal(&mut d.session);
            }
            Err(e) => {
                let note = self.edit_error(&e);
                self.say(note, Tone::Warn);
            }
        }
    }

    /// A key while a popup is over the text. True when the popup took it; any
    /// other key closes the popup and goes on to do what it does.
    fn popup_key(&mut self, key: &KeyInput, cx: &mut Ctx) -> bool {
        let Some(d) = self.doc_mut() else {
            return false;
        };
        let Some(popup) = d.popup.as_mut() else {
            return false;
        };
        let list = popup.selected().is_some();
        match key.key() {
            Key::Esc => d.popup = None,
            Key::Down if list => popup.step(1),
            Key::Up if list => popup.step(-1),
            Key::PageDown if list => popup.step(LIST_ROWS as isize),
            Key::PageUp if list => popup.step(-(LIST_ROWS as isize)),
            Key::Enter | Key::Tab if list => self.accept_popup(cx),
            _ => {
                d.popup = None;
                return false;
            }
        }
        true
    }

    fn step(&mut self, forward: bool) {
        let Some(d) = self.doc_mut() else { return };
        let version = d.version;
        d.find.refresh(&d.session, version);
        if let Some((a, b)) = d.find.step(&d.session, forward) {
            d.session.set_selection(a, b);
            d.view.reveal(&mut d.session);
        }
    }

    // ---- the clipboard ----------------------------------------------------

    /// The one-line field that has the keyboard, in the order the keys are taken: the new
    /// page's name, the rename name, the replacement, the find text.
    pub(super) fn typing_field(&mut self) -> Option<&mut Field> {
        if self.naming.is_some() {
            return self.naming.as_mut().map(|n| &mut n.field);
        }
        let d = self.doc_mut()?;
        if d.rename.is_some() {
            d.rename.as_mut()
        } else if d.in_find && d.in_replace {
            Some(&mut d.find.replacement)
        } else if d.in_find {
            Some(&mut d.find.field)
        } else {
            None
        }
    }

    /// A field changed other than by a key: what a key's `Event::Edited` does after it.
    pub(super) fn field_edited(&mut self) {
        if let Some(n) = self.naming.as_mut() {
            n.error = None;
        } else if self
            .doc_mut()
            .is_some_and(|d| d.in_find && !d.in_replace && d.rename.is_none())
        {
            self.land_on_first_match();
        }
    }

    /// A clipboard key in a one-line field. The copy and the cut go out as effects like the
    /// document's; the cut takes the text out only once the clipboard has it, and only if it
    /// is still what is selected.
    pub(super) fn field_clipboard(&mut self, what: Clipboard, cx: &mut Ctx) {
        match what {
            Clipboard::Copy | Clipboard::Cut => {
                let Some(text) = self.typing_field().and_then(|f| f.selected_text()) else {
                    return;
                };
                let task = if what == Clipboard::Cut {
                    Clip::CutField(text.clone())
                } else {
                    Clip::Copy
                };
                self.write_clipboard(text, task, cx);
            }
            Clipboard::Paste => {
                let body = theorem_workbench_core::effect::EffectBody::ClipboardRead;
                if let Err(e) = self.emit_clip(cx, body, Clip::PasteField) {
                    self.say(super::flow::emit_notice(e), Tone::Warn);
                }
            }
        }
    }

    /// Through the core's effects only: the panel keeps no buffer of its own.
    fn clipboard(&mut self, what: Clipboard, cx: &mut Ctx) {
        let Some(d) = self.doc_mut() else { return };
        match what {
            Clipboard::Copy | Clipboard::Cut => {
                let (Some(text), Some(selection)) =
                    (d.session.selected_text(), d.session.selection())
                else {
                    d.notice("Nothing is selected.", Tone::Info);
                    return;
                };
                if what == Clipboard::Cut && d.session.config().read_only {
                    let note = self.edit_error(&EditError::ReadOnly);
                    self.say(note, Tone::Warn);
                    return;
                }
                let task = if what == Clipboard::Cut {
                    Clip::Cut {
                        text: text.clone(),
                        selection,
                    }
                } else {
                    Clip::Copy
                };
                self.write_clipboard(text, task, cx);
            }
            Clipboard::Paste => {
                if d.session.config().read_only {
                    let note = self.edit_error(&EditError::ReadOnly);
                    self.say(note, Tone::Warn);
                    return;
                }
                if let Err(e) = self.emit_clip(
                    cx,
                    theorem_workbench_core::effect::EffectBody::ClipboardRead,
                    Clip::Paste,
                ) {
                    self.say(super::flow::emit_notice(e), Tone::Warn);
                }
            }
        }
    }

    pub(super) fn relayout(&mut self) {
        let area = Rect::new(0, 0, self.body.0, self.body.1);
        let Some(frame) = self.frame(area) else {
            return;
        };
        if let Some(d) = self.doc_mut() {
            let size = (frame.text.width, frame.text.height);
            if d.view.size() != size {
                d.view.resize(&mut d.session, size.0, size.1);
                // The place the agent edited stays in view until the person
                // moves; else the caret does.
                match d.followed {
                    Some(at) => d.view.reveal_at(&mut d.session, at),
                    None => d.view.reveal(&mut d.session),
                }
            }
        }
    }
}
