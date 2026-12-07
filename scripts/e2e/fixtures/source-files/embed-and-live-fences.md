# Fences

An embed the editor does not know, kept byte for byte:

```theorem-embed
{"kind":"unknown-kind","target":"proof:7","label":"A proof"}
```

A live block of a kind the parser knows:

```theorem-live {"kind":"query","view":"open-tasks"}
SELECT * FROM tasks WHERE open
```

And an ordinary fence that must not be treated as either:

````markdown
```theorem-embed
nested, quoted, not an embed
```
````
