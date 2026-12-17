//! A part's document through the dossier's edits: imported, rebuilt, filleted, rebased.

use cadrs_kernel::{DefaultKernel, Kernel, Primitive};
use nalgebra::Point3;
use theorem_studio::{Edit, Hint, Step, addable_json, apply, blank, rebased, rebuilt, scripted};

fn block(x: f64, y: f64, z: f64) -> Vec<u8> {
    let mut k = DefaultKernel::new();
    let made = k
        .primitive(&Primitive::Box {
            min: Point3::new(0.0, 0.0, 0.0),
            max: Point3::new(x, y, z),
        })
        .expect("a block");
    k.export_step(&made.bodies).expect("STEP")
}

#[test]
fn a_blank_document_has_no_parts() {
    let files = blank("Part").unwrap();
    let run = rebuilt(&files.document, &files.blobs).unwrap();
    assert!(run.bodies.is_empty());
    assert!(run.features.is_empty());
}

#[test]
fn an_imported_part_is_meshed_with_names() {
    let files = scripted("Plate", &block(40.0, 20.0, 5.0)).unwrap();
    let run = rebuilt(&files.document, &files.blobs).unwrap();
    assert_eq!(run.bodies.len(), 1, "{:?}", run.problem);
    let body = &run.bodies[0];
    assert!((body.volume - 4000.0).abs() < 1.0, "{}", body.volume);
    assert_eq!(body.faces.len(), 6);
    assert_eq!(body.edge_list.len(), 12);
    assert!(body.faces.iter().all(|f| !f.name.is_empty()));
    assert_eq!(run.features.len(), 1);
    assert_eq!(run.features[0].kind, "Import");
}

#[test]
fn a_fillet_added_and_given_an_edge_rounds_it() {
    let files = scripted("Plate", &block(40.0, 20.0, 5.0)).unwrap();
    let before = rebuilt(&files.document, &files.blobs).unwrap();
    let body = &before.bodies[0];

    let added = apply(&files.document, &files.blobs, &Edit::Add { kind: "Fillet".into() }).unwrap();
    let id = added.added.expect("the fillet's id");
    let edge = &body.edge_list[0];
    let seed: Vec<f64> = edge.points[..3].iter().map(|v| *v as f64).collect();
    let value = serde_json::from_str(&format!(
        r#"{{"Edge":{{"part":{},"edge":{},"seed":[{},{},{}]}}}}"#,
        body.part, edge.name, seed[0], seed[1], seed[2]
    ))
    .unwrap();
    let picked = apply(
        &added.files.document,
        &added.files.blobs,
        &Edit::Push { id, path: vec![Step::Field("entities".into())], value },
    )
    .unwrap();
    let after = rebuilt(&picked.files.document, &picked.files.blobs).unwrap();
    let fillet = after.features.iter().find(|f| f.kind == "Fillet").unwrap();
    assert!(fillet.error.is_none(), "{:?}", fillet.error);
    assert!(after.bodies[0].volume < body.volume - 0.1, "{} vs {}", after.bodies[0].volume, body.volume);

    // The part's script made a longer plate: the fillet rebuilds on it.
    let moved = rebased(&picked.files.document, &picked.files.blobs, &block(60.0, 20.0, 5.0)).unwrap();
    let longer = rebuilt(&moved.document, &moved.blobs).unwrap();
    let fillet = longer.features.iter().find(|f| f.kind == "Fillet").unwrap();
    assert!(fillet.error.is_none(), "{:?}", fillet.error);
    assert!(longer.bodies[0].volume > after.bodies[0].volume + 1000.0);
}

#[test]
fn a_parameter_is_set_by_its_path() {
    let files = scripted("Plate", &block(40.0, 20.0, 5.0)).unwrap();
    let added = apply(&files.document, &files.blobs, &Edit::Add { kind: "Shell".into() }).unwrap();
    let id = added.added.unwrap();
    let run = rebuilt(&added.files.document, &added.files.blobs).unwrap();
    let shell = run.features.iter().find(|f| f.kind == "Shell").unwrap();
    let field = shell.params.as_object().unwrap().keys().find(|k| k.contains("thick")).cloned();
    if let Some(field) = field {
        let set = apply(
            &added.files.document,
            &added.files.blobs,
            &Edit::Set { id, sets: vec![(vec![Step::Field(field.clone())], serde_json::json!(1.5))] },
        );
        assert!(set.is_ok(), "{set:?}");
    }
    let wrong = apply(
        &added.files.document,
        &added.files.blobs,
        &Edit::Set { id, sets: vec![(vec![Step::Field("nothing".into())], serde_json::json!(1))] },
    );
    assert!(wrong.is_err());
}

#[test]
fn every_addable_feature_is_listed() {
    let value: serde_json::Value = serde_json::from_str(&addable_json().unwrap()).unwrap();
    assert!(value.as_array().unwrap().len() > 10);
}

#[test]
fn a_fillets_edges_are_picked_and_its_choices_listed() {
    let files = scripted("Plate", &block(40.0, 20.0, 5.0)).unwrap();
    let added = apply(&files.document, &files.blobs, &Edit::Add { kind: "Fillet".into() }).unwrap();
    let run = rebuilt(&added.files.document, &added.files.blobs).unwrap();
    let fillet = run.features.iter().find(|f| f.kind == "Fillet").unwrap();
    let entities = fillet.hints.iter().find_map(|h| match h {
        Hint::Pick { path, single: false, takes } if matches!(path.as_slice(), [Step::Field(f)] if f == "entities") => Some(takes),
        _ => None,
    });
    let takes = entities.unwrap_or_else(|| panic!("{:?}", fillet.hints));
    assert!(takes.iter().any(|t| t.what == "edge" && t.wrap == Some("Edge")), "{takes:?}");
    assert!(fillet.hints.iter().any(|h| matches!(h, Hint::Choice { options, .. } if options.len() > 1)));
}

#[test]
fn a_number_is_typed_as_cadrs_dialogs_take_it() {
    let files = scripted("Plate", &block(40.0, 20.0, 5.0)).unwrap();
    let added = apply(&files.document, &files.blobs, &Edit::Add { kind: "Fillet".into() }).unwrap();
    let id = added.added.unwrap();
    let run = rebuilt(&added.files.document, &added.files.blobs).unwrap();
    let fillet = run.features.iter().find(|f| f.kind == "Fillet").unwrap();
    let radius = fillet.numbers.iter().position(|n| n.quantity == "length").expect("a length");
    let typed = apply(
        &added.files.document,
        &added.files.blobs,
        &Edit::Number { id, index: radius, expr: "1.5 mm + 0.5 mm".into() },
    )
    .unwrap();
    let run = rebuilt(&typed.files.document, &typed.files.blobs).unwrap();
    let fillet = run.features.iter().find(|f| f.kind == "Fillet").unwrap();
    assert!((fillet.numbers[radius].value - 2.0).abs() < 1e-9, "{:?}", fillet.numbers[radius]);
    assert_eq!(fillet.numbers[radius].expr, "1.5 mm + 0.5 mm");
    let wrong = apply(
        &typed.files.document,
        &typed.files.blobs,
        &Edit::Number { id, index: radius, expr: "two".into() },
    );
    assert!(wrong.is_err());
}

#[test]
fn a_blank_part_given_a_script_imports_it_first() {
    let files = blank("Part").unwrap();
    let added = apply(&files.document, &files.blobs, &Edit::Add { kind: "Shell".into() }).unwrap();
    let moved = rebased(&added.files.document, &added.files.blobs, &block(40.0, 20.0, 5.0)).unwrap();
    let run = rebuilt(&moved.document, &moved.blobs).unwrap();
    assert_eq!(run.features.first().map(|f| f.kind.as_str()), Some("Import"));
    assert_eq!(run.features.len(), 2);
    assert_eq!(run.bodies.len(), 1, "{:?}", run.problem);
}

#[test]
fn a_script_given_to_a_dropped_file_leaves_the_file() {
    let files = theorem_studio::importing("Bracket", "bracket.step", &block(10.0, 10.0, 10.0)).unwrap();
    let moved = rebased(&files.document, &files.blobs, &block(40.0, 20.0, 5.0)).unwrap();
    let run = rebuilt(&moved.document, &moved.blobs).unwrap();
    assert_eq!(run.features.iter().filter(|f| f.kind == "Import").count(), 2);
    let volume: f64 = run.bodies.iter().map(|b| b.volume).sum();
    assert!((volume - 5000.0).abs() < 1.0, "{volume}");
    // A second change of the script replaces only its own import.
    let again = rebased(&moved.document, &moved.blobs, &block(60.0, 20.0, 5.0)).unwrap();
    let run = rebuilt(&again.document, &again.blobs).unwrap();
    let volume: f64 = run.bodies.iter().map(|b| b.volume).sum();
    assert!((volume - 7000.0).abs() < 1.0, "{volume}");
}
