import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/** El plan Hobby de Vercel solo admite 12 funciones por despliegue (cada archivo de api/ es una): pasarse hace fallar el despliegue entero */
const MAX_FUNCTIONS = 12

describe('funciones de Vercel', () => {
  it(`api/ no pasa de ${MAX_FUNCTIONS} funciones (si hace falta otra, añade una ruta a una existente)`, () => {
    const dir = path.resolve(__dirname, '../../api')
    const files = fs.readdirSync(dir).filter((f) => /\.(ts|js|mjs)$/.test(f))
    expect(files.length, files.join(', ')).toBeLessThanOrEqual(MAX_FUNCTIONS)
  })
})
