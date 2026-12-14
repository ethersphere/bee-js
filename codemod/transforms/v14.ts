import * as ts from 'typescript'

const SOURCE_MODULES = new Set(['@ethersphere/bee-js', '@ethersphere/core-sdk'])

interface Edit {
  start: number
  end: number
  text: string
}

type FunctionLike = ts.ArrowFunction | ts.FunctionExpression | ts.FunctionDeclaration

interface Conversion {
  edits: Edit[]
  usesAddress: boolean
  usesData: boolean
}

function isFunctionLike(node: ts.Node): node is FunctionLike {
  return ts.isArrowFunction(node) || ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)
}

function unwrap(expr: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expr) || ts.isAwaitExpression(expr) || ts.isAsExpression(expr)) {
    expr = expr.expression
  }

  return expr
}

function applyEdits(text: string, offset: number, edits: Edit[]): string {
  let result = text

  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    result = result.slice(0, edit.start - offset) + edit.text + result.slice(edit.end - offset)
  }

  return result
}

function isReference(id: ts.Identifier): boolean {
  const parent = id.parent

  if (ts.isPropertyAccessExpression(parent) && parent.name === id) return false

  if ((ts.isPropertyAssignment(parent) || ts.isPropertyDeclaration(parent)) && parent.name === id) return false

  if (ts.isBindingElement(parent) && parent.propertyName === id) return false

  if ((ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) && parent.propertyName === id) return false

  return true
}

function isAsync(fn: FunctionLike): boolean {
  return !!fn.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.AsyncKeyword)
}

function isEmptyArray(expr: ts.Expression | undefined): boolean {
  if (!expr) return false

  const inner = unwrap(expr)

  return ts.isArrayLiteralExpression(inner) && inner.elements.length === 0
}

function hasEscapingJump(body: ts.Node): boolean {
  let found = false

  const walk = (node: ts.Node, insideLoop: boolean): void => {
    if (found || isFunctionLike(node) || ts.isMethodDeclaration(node)) return

    if (ts.isReturnStatement(node)) {
      found = true

      return
    }

    if ((ts.isBreakStatement(node) || ts.isContinueStatement(node)) && !insideLoop) {
      found = true

      return
    }

    const nestedLoop = ts.isIterationStatement(node, false) || ts.isSwitchStatement(node)
    ts.forEachChild(node, child => walk(child, insideLoop || nestedLoop))
  }
  ts.forEachChild(body, child => walk(child, false))

  return found
}

function indentationAt(sourceFile: ts.SourceFile, position: number): number {
  const { line } = sourceFile.getLineAndCharacterOfPosition(position)
  const lineStart = sourceFile.getPositionOfLineAndCharacter(line, 0)

  return position - lineStart
}

function dedent(text: string, columns: number): string {
  if (columns <= 0) return text

  const leading = new RegExp(`^ {0,${columns}}`)

  return text
    .split('\n')
    .map((line, index) => (index === 0 ? line : line.replace(leading, '')))
    .join('\n')
}

function rewriteChunkUses(scope: ts.Node, chunkName: string, boundAddressName: string | null): Conversion | null {
  const edits: Edit[] = []
  let usesAddress = false
  let usesData = false
  let failed = false

  const walk = (node: ts.Node): void => {
    if (failed) return

    if (
      ts.isCallExpression(node) &&
      node.arguments.length === 0 &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === chunkName
    ) {
      const method = node.expression.name.text

      if (method === 'build' || method === 'hash') {
        const replacement = method === 'build' ? 'data' : 'address'
        edits.push({ start: node.getStart(), end: node.getEnd(), text: replacement })
        usesData ||= method === 'build'
        usesAddress ||= method === 'hash'

        return
      }
    }

    if (ts.isIdentifier(node) && isReference(node)) {
      if (node.text === chunkName) {
        failed = true

        return
      }

      if (node.text === 'data') {
        failed = true

        return
      }

      if (node.text === 'address') {
        if (boundAddressName !== 'address') {
          failed = true

          return
        }
        usesAddress = true
      }
    }

    ts.forEachChild(node, walk)
  }
  walk(scope)

  return failed ? null : { edits, usesAddress, usesData }
}

function chunkParameter(conversion: Conversion, annotate: boolean): string {
  const names = [conversion.usesAddress && 'address', conversion.usesData && 'data'].filter(Boolean)

  if (names.length === 0) return ''

  return `{ ${names.join(', ')} }${annotate ? ': SplitChunk' : ''}`
}

function parameterEdit(fn: FunctionLike, parameter: string): Edit {
  const hasParens = fn.getChildren().some(child => child.kind === ts.SyntaxKind.OpenParenToken)

  if (hasParens) {
    return { start: fn.parameters.pos, end: fn.parameters.end, text: parameter }
  }

  return { start: fn.parameters[0]!.getStart(), end: fn.parameters.end, text: `(${parameter})` }
}

function convertBatchCallback(fn: FunctionLike, sourceFile: ts.SourceFile, annotate: boolean): string | null {
  const [batchParam] = fn.parameters

  if (fn.parameters.length !== 1 || !batchParam || !ts.isIdentifier(batchParam.name)) return null

  if (!isAsync(fn) || !fn.body || !ts.isBlock(fn.body)) return null

  const statements = fn.body.statements
  const loop = statements[0]
  const trailing = statements.slice(1)

  if (!loop || !ts.isForOfStatement(loop)) return null

  if (
    trailing.length > 1 ||
    (trailing[0] && !(ts.isReturnStatement(trailing[0]) && isEmptyArray(trailing[0].expression)))
  ) {
    return null
  }

  if (!ts.isIdentifier(loop.expression) || loop.expression.text !== batchParam.name.text) return null

  const declaration = ts.isVariableDeclarationList(loop.initializer) ? loop.initializer.declarations[0] : undefined

  if (!declaration || !ts.isObjectBindingPattern(declaration.name)) return null

  let chunkName: string | null = null
  let addressName: string | null = null

  for (const element of declaration.name.elements) {
    const key = (element.propertyName ?? element.name) as ts.Node

    if (element.dotDotDotToken || !ts.isIdentifier(key) || !ts.isIdentifier(element.name) || element.initializer) {
      return null
    }

    if (key.text === 'chunk') {
      chunkName = element.name.text
    } else if (key.text === 'address') {
      addressName = element.name.text
    } else {
      return null
    }
  }

  if (!chunkName || (addressName && addressName !== 'address') || hasEscapingJump(loop.statement)) return null

  if (isReferencedIn(loop.statement, batchParam.name.text)) return null

  const conversion = rewriteChunkUses(loop.statement, chunkName, addressName)

  if (!conversion) return null

  const innerStatements = ts.isBlock(loop.statement) ? loop.statement.statements : [loop.statement]
  const first = innerStatements[0]
  const last = innerStatements[innerStatements.length - 1]
  const edits: Edit[] = [parameterEdit(fn, chunkParameter(conversion, annotate))]

  if (fn.type) {
    edits.push({ start: fn.type.getStart(), end: fn.type.getEnd(), text: 'Promise<void>' })
  }

  if (first && last) {
    const innerText = applyEdits(
      sourceFile.text.slice(first.getStart(), last.getEnd()),
      first.getStart(),
      conversion.edits,
    )
    const shift = indentationAt(sourceFile, first.getStart()) - indentationAt(sourceFile, loop.getStart())
    edits.push({
      start: loop.getStart(),
      end: statements[statements.length - 1]!.getEnd(),
      text: dedent(innerText, shift),
    })
  } else {
    edits.push({ start: loop.getStart(), end: statements[statements.length - 1]!.getEnd(), text: '' })
  }

  return applyEdits(fn.getText(sourceFile), fn.getStart(sourceFile), edits)
}

function convertBuilderCallback(fn: FunctionLike, sourceFile: ts.SourceFile, annotate: boolean): string | null {
  const [chunkParam, keyParam, addressParam] = fn.parameters

  if (!chunkParam || fn.parameters.length > 3 || !fn.body || !ts.isIdentifier(chunkParam.name)) return null

  if (keyParam && (!ts.isIdentifier(keyParam.name) || isReferencedIn(fn.body, keyParam.name.text))) return null

  let boundAddressName: string | null = null

  if (addressParam) {
    if (!ts.isIdentifier(addressParam.name)) return null

    if (isReferencedIn(fn.body, addressParam.name.text)) {
      if (addressParam.name.text !== 'address') return null
      boundAddressName = 'address'
    }
  }

  const conversion = rewriteChunkUses(fn.body, chunkParam.name.text, boundAddressName)

  if (!conversion) return null

  const edits = [parameterEdit(fn, chunkParameter(conversion, annotate)), ...conversion.edits]

  return applyEdits(fn.getText(sourceFile), fn.getStart(sourceFile), edits)
}

function isReferencedIn(scope: ts.Node, name: string): boolean {
  let found = false

  const walk = (node: ts.Node): void => {
    if (found) return

    if (ts.isIdentifier(node) && node.text === name && isReference(node)) {
      found = true

      return
    }
    ts.forEachChild(node, walk)
  }
  walk(scope)

  return found
}

export function transform(sourceFile: ts.SourceFile, checker: ts.TypeChecker): string | null {
  const isJs = /\.[cm]?jsx?$/.test(sourceFile.fileName)
  const imports = sourceFile.statements.filter(
    (stmt): stmt is ts.ImportDeclaration =>
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      SOURCE_MODULES.has(stmt.moduleSpecifier.text),
  )

  const importedLocalName = (importedName: string): ts.ImportDeclaration | null => {
    for (const declaration of imports) {
      const bindings = declaration.importClause?.namedBindings

      if (bindings && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if ((element.propertyName ?? element.name).text === importedName) return declaration
        }
      }
    }

    return null
  }

  const splitterNames = new Set<string>()

  for (const declaration of imports) {
    const bindings = declaration.importClause?.namedBindings

    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        if ((element.propertyName ?? element.name).text === 'ChunkSplitter') splitterNames.add(element.name.text)
      }
    }
  }

  const edits: Edit[] = []
  let needsSplitChunkType = false

  const declaredFunction = (id: ts.Identifier): FunctionLike | null => {
    const symbol = checker.getSymbolAtLocation(id)
    const declaration = symbol?.valueDeclaration

    if (!symbol || !declaration || declaration.getSourceFile() !== sourceFile) return null

    let usages = 0
    const count = (node: ts.Node): void => {
      const nodeSymbol =
        ts.isIdentifier(node) && ts.isShorthandPropertyAssignment(node.parent)
          ? checker.getShorthandAssignmentValueSymbol(node.parent)
          : ts.isIdentifier(node)
            ? checker.getSymbolAtLocation(node)
            : undefined

      if (ts.isIdentifier(node) && node.text === id.text && isReference(node) && nodeSymbol === symbol) {
        const isDeclarationName =
          (ts.isVariableDeclaration(node.parent) || ts.isFunctionDeclaration(node.parent)) && node.parent.name === node

        if (!isDeclarationName) usages++
      }
      ts.forEachChild(node, count)
    }
    count(sourceFile)

    if (usages !== 1) return null

    if (ts.isFunctionDeclaration(declaration)) return declaration

    if (ts.isVariableDeclaration(declaration) && declaration.initializer && isFunctionLike(declaration.initializer)) {
      return declaration.initializer
    }

    return null
  }

  const convertCallback = (
    arg: ts.Expression,
    convert: (fn: FunctionLike, sf: ts.SourceFile, annotate: boolean) => string | null,
  ): { inline: string } | { reference: string } | null => {
    if (isFunctionLike(arg)) {
      const text = convert(arg, sourceFile, false)

      return text === null ? null : { inline: text }
    }

    if (ts.isIdentifier(arg)) {
      const fn = declaredFunction(arg)

      if (!fn) return null

      const annotate = !isJs
      const text = convert(fn, sourceFile, annotate)

      if (text === null) return null

      edits.push({ start: fn.getStart(sourceFile), end: fn.getEnd(), text })
      needsSplitChunkType ||= text.includes(': SplitChunk')

      return { reference: arg.text }
    }

    return null
  }

  const isUndefined = (expr: ts.Expression): boolean => ts.isIdentifier(expr) && expr.text === 'undefined'

  const rewriteSplitterConstructor = (node: ts.NewExpression): void => {
    const args = node.arguments

    if (!args || args.length === 0 || args.length > 3) return

    const [callback, maxShards, encrypted] = args

    if (maxShards && !isUndefined(maxShards)) return

    const properties: string[] = []
    const isNoop =
      ts.isPropertyAccessExpression(callback!) &&
      ts.isIdentifier(callback.expression) &&
      splitterNames.has(callback.expression.text) &&
      callback.name.text === 'NOOP'

    if (!isNoop) {
      const converted = convertCallback(callback!, convertBatchCallback)

      if (!converted) return

      properties.push('inline' in converted ? `onChunk: ${converted.inline}` : `onChunk: ${converted.reference}`)
    }

    if (encrypted && encrypted.kind !== ts.SyntaxKind.FalseKeyword) {
      properties.push(`encrypted: ${encrypted.getText(sourceFile)}`)
    }

    edits.push({
      start: args.pos,
      end: args.end,
      text: properties.length ? `{ ${properties.join(', ')} }` : '',
    })
  }

  const splitterVariables = new Set<string>()
  const rootVariables = new Set<string>()

  const isSplitterFinalize = (expr: ts.Expression): boolean => {
    const inner = unwrap(expr)

    return (
      ts.isCallExpression(inner) &&
      inner.arguments.length === 0 &&
      ts.isPropertyAccessExpression(inner.expression) &&
      inner.expression.name.text === 'finalize' &&
      ts.isIdentifier(inner.expression.expression) &&
      splitterVariables.has(inner.expression.expression.text)
    )
  }

  const collect = (node: ts.Node): void => {
    if (ts.isNewExpression(node) && ts.isIdentifier(node.expression) && splitterNames.has(node.expression.text)) {
      if (ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name)) {
        splitterVariables.add(node.parent.name.text)
      }
      rewriteSplitterConstructor(node)
    }

    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'saveRecursively' &&
      node.arguments[0] &&
      (isFunctionLike(node.arguments[0]) || ts.isIdentifier(node.arguments[0]))
    ) {
      const converted = convertCallback(node.arguments[0], convertBuilderCallback)

      if (converted && 'inline' in converted) {
        edits.push({
          start: node.arguments[0].getStart(sourceFile),
          end: node.arguments[0].getEnd(),
          text: converted.inline,
        })
      }
    }

    ts.forEachChild(node, collect)
  }
  collect(sourceFile)

  const collectRoots = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      isSplitterFinalize(node.initializer)
    ) {
      rootVariables.add(node.name.text)
    }
    ts.forEachChild(node, collectRoots)
  }
  collectRoots(sourceFile)

  const rewriteRootHashes = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      node.arguments.length === 0 &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'hash'
    ) {
      const receiver = node.expression.expression
      const isRoot = (ts.isIdentifier(receiver) && rootVariables.has(receiver.text)) || isSplitterFinalize(receiver)

      if (isRoot) {
        edits.push({ start: node.getStart(sourceFile), end: node.getEnd(), text: receiver.getText(sourceFile) })

        return
      }
    }
    ts.forEachChild(node, rewriteRootHashes)
  }
  rewriteRootHashes(sourceFile)

  // v14: Feed#createManifest resolves to an UploadResult instead of a bare reference, so its
  // value is narrowed back to `.reference` wherever the old code used the reference.
  // Bee and Feed are recognised by the symbols this file imports from bee-js (robust to
  // symlinked or renamed checkouts), with the bee-js path as a fallback for types that
  // reach the file without an import (factory functions, other modules).
  const beeClassNames = new Set<string>()
  const knownClasses = new Map<string, ts.Symbol>()

  const importElements = imports.flatMap(declaration => {
    const bindings = declaration.importClause?.namedBindings

    return bindings && ts.isNamedImports(bindings) ? [...bindings.elements] : []
  })

  for (const element of importElements) {
    const importedName = (element.propertyName ?? element.name).text
    const local = checker.getSymbolAtLocation(element.name)

    if (importedName === 'Bee') beeClassNames.add(element.name.text)

    if ((importedName === 'Bee' || importedName === 'Feed') && local) {
      knownClasses.set(importedName, local.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(local) : local)
    }
  }

  const knownBee = knownClasses.get('Bee')

  if (knownBee && !knownClasses.has('Feed')) {
    const feedProperty = checker.getDeclaredTypeOfSymbol(knownBee).getProperty('feed')
    const feedSymbol = feedProperty && checker.getTypeOfSymbolAtLocation(feedProperty, sourceFile).getSymbol()

    if (feedSymbol) knownClasses.set('Feed', feedSymbol)
  }

  const isBeeJsClass = (type: ts.Type, name: string): boolean => {
    const symbol = type.getSymbol()

    if (symbol === undefined || symbol.getName() !== name) return false

    if (knownClasses.get(name) === symbol) return true

    return (symbol.getDeclarations() ?? []).some(
      decl => ts.isClassDeclaration(decl) && /[/\\]bee-js[/\\]/.test(decl.getSourceFile().fileName),
    )
  }

  const beeVariables = new Set<string>()
  const collectBees = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isNewExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression) &&
      beeClassNames.has(node.initializer.expression.text)
    ) {
      beeVariables.add(node.name.text)
    }
    ts.forEachChild(node, collectBees)
  }
  collectBees(sourceFile)

  const isBee = (expr: ts.Expression): boolean =>
    (ts.isIdentifier(expr) && beeVariables.has(expr.text)) || isBeeJsClass(checker.getTypeAtLocation(expr), 'Bee')

  const isFeedNamespace = (expr: ts.Expression): boolean =>
    isBeeJsClass(checker.getTypeAtLocation(expr), 'Feed') ||
    (ts.isPropertyAccessExpression(expr) && expr.name.text === 'feed' && isBee(expr.expression))

  const UPLOAD_RESULT_FIELDS = new Set(['reference', 'historyAddress', 'tagUid', 'encryptionForced'])

  const bindsUploadResult = (name: ts.BindingName | undefined): boolean =>
    name !== undefined &&
    ts.isObjectBindingPattern(name) &&
    name.elements.some(element => {
      const key = element.propertyName ?? element.name

      return ts.isIdentifier(key) && UPLOAD_RESULT_FIELDS.has(key.text)
    })

  const outermost = (node: ts.Node): ts.Node => {
    while (ts.isParenthesizedExpression(node.parent)) node = node.parent

    return node
  }

  // True when the value is discarded or already read as an UploadResult (v14 code).
  const keepAsIs = (value: ts.Node): boolean => {
    const outer = outermost(value)
    const parent = outer.parent

    if (ts.isExpressionStatement(parent) || ts.isVoidExpression(parent)) return true

    if (ts.isPropertyAccessExpression(parent) && parent.expression === outer) {
      if (UPLOAD_RESULT_FIELDS.has(parent.name.text)) return true

      if (parent.name.text === 'then' && ts.isCallExpression(parent.parent)) {
        const callback = parent.parent.arguments[0]

        return Boolean(callback) && isFunctionLike(callback) && bindsUploadResult(callback.parameters[0]?.name)
      }
    }

    return ts.isVariableDeclaration(parent) && bindsUploadResult(parent.name)
  }

  const rewriteCreateManifest = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'createManifest' &&
      isFeedNamespace(node.expression.expression)
    ) {
      const awaited = ts.isAwaitExpression(outermost(node).parent) ? outermost(node).parent : null

      if (awaited) {
        if (!keepAsIs(awaited)) {
          edits.push({
            start: awaited.getStart(sourceFile),
            end: awaited.getEnd(),
            text: `(${awaited.getText(sourceFile)}).reference`,
          })
        }
      } else if (!keepAsIs(node)) {
        edits.push({ start: node.getEnd(), end: node.getEnd(), text: '.then(({ reference }) => reference)' })
      }
    }
    ts.forEachChild(node, rewriteCreateManifest)
  }
  rewriteCreateManifest(sourceFile)

  const accepted: Edit[] = []

  for (const edit of [...edits].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const previous = accepted[accepted.length - 1]

    if (previous && edit.start < previous.end) continue
    accepted.push(edit)
  }

  if (accepted.length === 0) return null

  const isCovered = (position: number): boolean => accepted.some(edit => position >= edit.start && position < edit.end)

  const allReferencesRewritten = (name: string): boolean => {
    let references = 0
    let uncovered = 0

    const walk = (node: ts.Node): void => {
      if (ts.isIdentifier(node) && node.text === name && !ts.isImportSpecifier(node.parent) && isReference(node)) {
        references++

        if (!isCovered(node.getStart(sourceFile))) uncovered++
      }
      ts.forEachChild(node, walk)
    }
    walk(sourceFile)

    return references > 0 && uncovered === 0
  }

  const removedNames = new Set(['ChunkEntry', 'ChunkBuilder'].filter(allReferencesRewritten))
  const splitChunkHost =
    needsSplitChunkType && !importedLocalName('SplitChunk')
      ? (importedLocalName('ChunkSplitter') ?? importedLocalName('ChunkBuilder') ?? imports[0] ?? null)
      : null

  for (const declaration of imports) {
    const bindings = declaration.importClause?.namedBindings

    if (!bindings || !ts.isNamedImports(bindings)) continue

    const kept = bindings.elements.filter(element => !removedNames.has((element.propertyName ?? element.name).text))
    const additions =
      declaration === splitChunkHost
        ? [/^import\s+type\b/.test(declaration.getText(sourceFile)) ? 'SplitChunk' : 'type SplitChunk']
        : []

    if (kept.length === bindings.elements.length && additions.length === 0) continue

    const specifiers = [...kept.map(element => element.getText(sourceFile)), ...additions]

    if (specifiers.length === 0 && !declaration.importClause?.name) {
      const end = sourceFile.text[declaration.getEnd()] === '\n' ? declaration.getEnd() + 1 : declaration.getEnd()
      accepted.push({ start: declaration.getStart(sourceFile), end, text: '' })
    } else {
      accepted.push({
        start: bindings.getStart(sourceFile),
        end: bindings.getEnd(),
        text: `{ ${specifiers.join(', ')} }`,
      })
    }
  }

  if (needsSplitChunkType && !importedLocalName('SplitChunk') && !splitChunkHost) {
    accepted.push({ start: 0, end: 0, text: `import type { SplitChunk } from '@ethersphere/bee-js'\n` })
  }

  return applyEdits(sourceFile.text, 0, accepted)
}
