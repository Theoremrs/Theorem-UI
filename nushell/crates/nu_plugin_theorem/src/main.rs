//! `nu_plugin_theorem`: register with `plugin add` from Nushell 0.116.1.

use nu_plugin::{MsgPackSerializer, serve_plugin};
use nu_plugin_theorem::TheoremPlugin;

fn main() {
    serve_plugin(&TheoremPlugin::from_environment(), MsgPackSerializer);
}
