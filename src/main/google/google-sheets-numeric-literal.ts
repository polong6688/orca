/** A number Sheets should keep numeric: optional sign, then digits with an optional fraction or a
 *  leading dot, and an optional exponent — e.g. 1, -2.5, +.5, 1., -1e3, -2.E-4. */
export const NUMERIC_LITERAL = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/
