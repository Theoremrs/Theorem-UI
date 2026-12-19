// Precomputed model-facing schema and vocabulary names for ui.present so chat startup does not eagerly evaluate generative-ui renderers (charts, maps, KaTeX, tables). Verified against styledGenerativeUILibrary in operations.test.ts.
export const VOCABULARY_NAMES: ReadonlySet<string> = new Set([
  "Header",
  "Text",
  "Caption",
  "Image",
  "Divider",
  "Diagram",
  "Map",
  "Fact",
  "Button",
  "Select",
  "Input",
  "DatePicker",
  "Checkbox",
  "Slider",
  "RadioGroup",
  "CheckboxGroup",
  "Form",
  "Card",
  "Col",
  "Row",
  "Spacer",
  "Badge",
  "Box",
  "Tabs",
  "ListView",
  "ListViewItem",
  "Steps",
  "Timeline",
  "Table",
  "Markdown",
  "Chart",
  "Citation",
  "Alert",
  "Carousel",
  "Icon",
  "Graph",
  "View"
])

export const PRESENT_SCHEMA: Record<string, unknown> = {
  "type": "object",
  "properties": {
    "_type": {
      "type": "string",
      "enum": [
        "Header",
        "Text",
        "Caption",
        "Image",
        "Divider",
        "Diagram",
        "Map",
        "Fact",
        "Button",
        "Select",
        "Input",
        "DatePicker",
        "Checkbox",
        "Slider",
        "RadioGroup",
        "CheckboxGroup",
        "Form",
        "Card",
        "Col",
        "Row",
        "Spacer",
        "Badge",
        "Box",
        "Tabs",
        "ListView",
        "ListViewItem",
        "Steps",
        "Timeline",
        "Table",
        "Markdown",
        "Chart",
        "Citation",
        "Alert",
        "Carousel",
        "Icon",
        "Graph",
        "View"
      ],
      "description": "Header: A section heading;Text: A run of text;Caption: Secondary, de-emphasized t;Image: An image;Divider: A horizontal rule between ;Diagram: A diagram drawn from Merma;Map: Places on a map, such as t;Fact: A label/value pair, render;Button: A clickable button;Select: A dropdown selector;Input: A text input;DatePicker: A date, datetime, or time ;Checkbox: A checkbox with a label;Slider: A numeric range control;RadioGroup: A group of mutually exclus;CheckboxGroup: A group of checkbox option;Form: Wraps named child controls;Card: A module the reader scans ;Col: A vertical stack; children;Row: A horizontal row; children;Spacer: Empty space that pushes ne;Badge: A small labeled tag, e;Box: A generic container for co;Tabs: Panels the user switches b;ListView: A vertical list container;ListViewItem: A row inside a ListView;Steps: Numbered steps to follow i;Timeline: Events in time order, each;Table: Tabular data: `columns` an;Markdown: A markdown string, rendere;Chart: A chart with its evidence;Citation: A source the answer draws ;Alert: A highlighted message conv;Carousel: A horizontally scrollable ;Icon: A small line icon from the;Graph: A DAG of nodes and what ea;View: Live Observable cells the "
    },
    "_key": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        }
      ]
    },
    "text": {
      "type": [
        "string",
        "number"
      ]
    },
    "size": {
      "anyOf": [
        {
          "enum": [
            "sm",
            "md",
            "lg",
            "xl",
            "2xl",
            "3xl"
          ]
        },
        {
          "anyOf": [
            {
              "enum": [
                "sm",
                "md",
                "lg"
              ]
            },
            {
              "type": "number"
            }
          ]
        },
        {
          "enum": [
            "sm",
            "md",
            "lg"
          ]
        }
      ]
    },
    "value": {
      "anyOf": [
        {
          "type": [
            "string",
            "number"
          ]
        },
        {
          "type": "string"
        }
      ]
    },
    "weight": {
      "enum": [
        "normal",
        "medium",
        "semibold",
        "bold"
      ]
    },
    "color": {
      "anyOf": [
        {
          "enum": [
            "emphasis",
            "secondary",
            "alpha-70",
            "white",
            "white-70",
            "white-50"
          ]
        },
        {
          "type": "string"
        }
      ]
    },
    "src": {
      "type": "string"
    },
    "alt": {
      "type": "string"
    },
    "round": {
      "type": "boolean"
    },
    "flush": {
      "type": "boolean"
    },
    "code": {
      "type": "string"
    },
    "places": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "label": {
            "type": "string"
          },
          "lat": {
            "type": "number"
          },
          "lng": {
            "type": "number"
          },
          "detail": {
            "type": "string"
          }
        },
        "required": [
          "label",
          "lat",
          "lng"
        ]
      }
    },
    "route": {
      "type": "boolean"
    },
    "label": {
      "anyOf": [
        {
          "type": [
            "string",
            "number"
          ]
        },
        {
          "type": "string"
        }
      ]
    },
    "delta": {
      "type": "string"
    },
    "trend": {
      "enum": [
        "up",
        "down",
        "flat"
      ]
    },
    "upIsGood": {
      "type": "boolean"
    },
    "buttonStyle": {
      "enum": [
        "primary",
        "secondary",
        "outline",
        "ghost",
        "danger"
      ]
    },
    "block": {
      "type": "boolean"
    },
    "submit": {
      "type": "boolean"
    },
    "undoable": {
      "type": "boolean"
    },
    "options": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "label": {
            "type": "string"
          },
          "value": {
            "type": "string"
          }
        },
        "required": [
          "label",
          "value"
        ]
      }
    },
    "placeholder": {
      "anyOf": [
        {
          "type": [
            "string",
            "number"
          ]
        },
        {
          "type": "string"
        }
      ]
    },
    "name": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "enum": [
            "sun",
            "moon",
            "cloud",
            "rain",
            "snow",
            "wind",
            "play",
            "pause",
            "check",
            "x",
            "star",
            "heart",
            "arrow-right",
            "arrow-up-right",
            "chevron-right",
            "calendar",
            "clock",
            "map-pin",
            "plane",
            "truck",
            "credit-card",
            "user",
            "search",
            "bell"
          ]
        }
      ]
    },
    "defaultValue": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "number"
        },
        {
          "type": "array",
          "items": {
            "type": "string"
          }
        }
      ]
    },
    "required": {
      "type": "boolean"
    },
    "inputType": {
      "anyOf": [
        {
          "enum": [
            "text",
            "password",
            "number"
          ]
        },
        {
          "enum": [
            "date",
            "datetime",
            "time"
          ]
        }
      ]
    },
    "multiline": {
      "type": "boolean"
    },
    "minLength": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "maxLength": {
      "type": "integer",
      "minimum": 0,
      "maximum": 9007199254740991
    },
    "min": {
      "anyOf": [
        {
          "type": "number"
        },
        {
          "type": "string"
        }
      ]
    },
    "max": {
      "anyOf": [
        {
          "type": "number"
        },
        {
          "type": "string"
        }
      ]
    },
    "defaultChecked": {
      "type": "boolean"
    },
    "variant": {
      "anyOf": [
        {
          "enum": [
            "checkbox",
            "switch"
          ]
        },
        {
          "type": "string"
        },
        {
          "enum": [
            "bar",
            "line",
            "sparkline",
            "area"
          ]
        }
      ]
    },
    "step": {
      "type": "number"
    },
    "unit": {
      "type": "string"
    },
    "progress": {
      "type": "boolean"
    },
    "gap": {
      "type": "number",
      "minimum": 0,
      "maximum": 8
    },
    "padding": {
      "type": "number",
      "minimum": 0,
      "maximum": 8
    },
    "background": {
      "type": "string"
    },
    "asForm": {
      "type": "boolean"
    },
    "confirm": {
      "type": "object",
      "properties": {
        "label": {
          "type": [
            "string",
            "number"
          ]
        },
        "_action": {
          "type": "object",
          "properties": {
            "type": {
              "type": "string"
            }
          },
          "required": [
            "type"
          ],
          "additionalProperties": {}
        }
      },
      "required": [
        "label"
      ]
    },
    "cancel": {
      "type": "object",
      "properties": {
        "label": {
          "type": [
            "string",
            "number"
          ]
        },
        "_action": {
          "type": "object",
          "properties": {
            "type": {
              "type": "string"
            }
          },
          "required": [
            "type"
          ],
          "additionalProperties": {}
        }
      },
      "required": [
        "label"
      ]
    },
    "align": {
      "enum": [
        "start",
        "center",
        "end"
      ]
    },
    "justify": {
      "enum": [
        "start",
        "center",
        "end",
        "between"
      ]
    },
    "width": {
      "type": [
        "string",
        "number"
      ]
    },
    "height": {
      "type": [
        "string",
        "number"
      ]
    },
    "radius": {
      "anyOf": [
        {
          "type": "string",
          "const": "full"
        },
        {
          "type": "number"
        }
      ]
    },
    "tabs": {
      "type": "array",
      "items": {
        "type": [
          "string",
          "number"
        ]
      }
    },
    "steps": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "detail": {
            "type": [
              "string",
              "number"
            ]
          }
        },
        "required": [
          "title"
        ]
      }
    },
    "items": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "time": {
            "type": [
              "string",
              "number"
            ]
          },
          "detail": {
            "type": [
              "string",
              "number"
            ]
          }
        },
        "required": [
          "time",
          "title"
        ]
      }
    },
    "columns": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "label": {
            "type": "string"
          },
          "format": {
            "type": "object",
            "properties": {
              "kind": {
                "enum": [
                  "text",
                  "number",
                  "currency",
                  "percent",
                  "delta",
                  "date",
                  "boolean",
                  "link",
                  "badge",
                  "list"
                ]
              },
              "currency": {
                "type": "string"
              },
              "decimals": {
                "type": "number"
              },
              "unit": {
                "type": "string"
              },
              "upIsGood": {
                "type": "boolean"
              },
              "style": {
                "enum": [
                  "date",
                  "datetime",
                  "relative"
                ]
              },
              "tones": {
                "type": "object",
                "additionalProperties": {
                  "enum": [
                    "neutral",
                    "success",
                    "warning",
                    "danger"
                  ]
                }
              }
            },
            "required": [
              "kind"
            ]
          },
          "align": {
            "enum": [
              "start",
              "end"
            ]
          },
          "priority": {
            "enum": [
              "primary",
              "secondary"
            ]
          }
        },
        "required": [
          "label"
        ]
      }
    },
    "rows": {
      "type": "array",
      "items": {
        "type": "array",
        "items": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "number"
            },
            {
              "type": "boolean"
            },
            {
              "type": "null"
            },
            {
              "type": "array",
              "items": {
                "type": [
                  "string",
                  "number"
                ]
              }
            }
          ]
        }
      }
    },
    "caption": {
      "type": "string"
    },
    "data": {},
    "series": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "label": {
            "type": "string"
          },
          "color": {
            "type": "string"
          },
          "data": {
            "type": "array",
            "items": {
              "type": "object",
              "properties": {
                "label": {
                  "type": "string"
                },
                "value": {
                  "type": "number"
                }
              },
              "required": [
                "value"
              ]
            }
          }
        },
        "required": [
          "data"
        ]
      }
    },
    "stacked": {
      "type": "boolean"
    },
    "showAxis": {
      "type": "boolean"
    },
    "showLegend": {
      "type": "boolean"
    },
    "units": {
      "type": "string"
    },
    "source": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": [
            "string",
            "number"
          ]
        }
      ]
    },
    "sourceUrl": {
      "type": "string"
    },
    "url": {
      "type": "string"
    },
    "snippet": {
      "type": [
        "string",
        "number"
      ]
    },
    "tone": {
      "enum": [
        "info",
        "success",
        "warning",
        "danger"
      ]
    },
    "nodes": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "id": {
            "type": "string"
          },
          "label": {
            "type": "string"
          },
          "dependsOn": {
            "type": "array",
            "items": {
              "type": "string"
            }
          },
          "state": {
            "enum": [
              "done",
              "active",
              "pending"
            ]
          }
        },
        "required": [
          "id"
        ]
      }
    },
    "id": {
      "type": "string"
    },
    "cells": {
      "type": "array",
      "items": {
        "type": "string"
      }
    },
    "children": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "array",
          "items": {
            "type": "object"
          }
        },
        {
          "type": "object"
        }
      ]
    },
    "a2ui": {
      "type": "array",
      "items": {
        "type": "object"
      },
      "description": "Each {\"version\":\"v0.9\", createSurface|updateComponents|updateDataModel}; components [{\"id\",\"component\":\"Type\",...props}]"
    }
  },
  "additionalProperties": true
}
