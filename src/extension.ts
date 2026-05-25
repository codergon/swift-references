import * as path from 'path';
import * as vscode from 'vscode';

const WORD_PATTERN = /[A-Za-z_][A-Za-z0-9_]*/;
const SWIFT_GLOB = '**/*.swift';
const SWIFT_EXCLUDE_GLOB = '**/{.build,DerivedData,Pods,Carthage,node_modules}/**';
const MODIFIER_PATTERN = String.raw`(?:public|private|fileprivate|internal|open|static|final|indirect|mutating|nonmutating|override|required|convenience|lazy|weak|unowned|class)\s+`;
const ATTRIBUTE_PATTERN = String.raw`(?:@[A-Za-z_][A-Za-z0-9_]*(?:\([^)]*\))?\s*)`;
const DECLARATION_KEYWORDS = ['struct', 'class', 'enum', 'protocol', 'actor', 'extension', 'func', 'let', 'var', 'typealias'];
const DECLARATION_REGEX = new RegExp(
  String.raw`^\s*(?:${ATTRIBUTE_PATTERN})*(?:${MODIFIER_PATTERN})*(?<keyword>${DECLARATION_KEYWORDS.join('|')})\s+(?<symbol>[A-Za-z_][A-Za-z0-9_]*)\b`
);

type SymbolContext = {
  symbol: string;
  range: vscode.Range;
  isCall: boolean;
  isMemberAccess: boolean;
};

type DeclarationCandidate = {
  location: vscode.Location;
  keyword: string;
  lineText: string;
  score: number;
};

export function activate(context: vscode.ExtensionContext) {
  const selector: vscode.DocumentSelector = { language: 'swift', scheme: 'file' };

  context.subscriptions.push(
    vscode.languages.registerDefinitionProvider(selector, {
      async provideDefinition(document, position, token) {
        const symbolContext = getSymbolContext(document, position);

        if (!symbolContext || isDeclarationLine(document.lineAt(position.line).text, symbolContext.symbol)) {
          return undefined;
        }

        const declarations = await findDeclarations(symbolContext, document.uri, token);
        return declarations[0]?.location;
      }
    }),
    vscode.languages.registerReferenceProvider(selector, {
      async provideReferences(document, position, referenceContext, token) {
        const symbolContext = getSymbolContext(document, position);

        if (!symbolContext) {
          return undefined;
        }

        return findReferences(symbolContext.symbol, referenceContext.includeDeclaration, token);
      }
    })
  );
}

export function deactivate() {}

async function findDeclarations(
  symbolContext: SymbolContext,
  currentUri: vscode.Uri,
  token: vscode.CancellationToken
): Promise<DeclarationCandidate[]> {
  const files = await getSwiftFiles(currentUri);
  const candidates: DeclarationCandidate[] = [];

  for (const file of files) {
    if (token.isCancellationRequested) {
      return [];
    }

    const document = await vscode.workspace.openTextDocument(file);
    candidates.push(...findDeclarationsInDocument(document, symbolContext, currentUri));
  }

  return candidates.sort((left, right) => right.score - left.score || compareLocations(left.location, right.location));
}

function findDeclarationsInDocument(
  document: vscode.TextDocument,
  symbolContext: SymbolContext,
  currentUri: vscode.Uri
): DeclarationCandidate[] {
  const candidates: DeclarationCandidate[] = [];

  for (let lineIndex = 0; lineIndex < document.lineCount; lineIndex += 1) {
    const lineText = document.lineAt(lineIndex).text;
    const codeText = stripLineComment(lineText);
    const match = DECLARATION_REGEX.exec(codeText);

    if (!match?.groups || match.groups.symbol !== symbolContext.symbol) {
      continue;
    }

    const symbolStart = lineText.indexOf(symbolContext.symbol, match.index);
    const range = new vscode.Range(lineIndex, symbolStart, lineIndex, symbolStart + symbolContext.symbol.length);
    const location = new vscode.Location(document.uri, range);
    const keyword = match.groups.keyword;

    candidates.push({
      location,
      keyword,
      lineText,
      score: scoreDeclaration(document, currentUri, keyword, symbolContext)
    });
  }

  return candidates;
}

function scoreDeclaration(
  document: vscode.TextDocument,
  currentUri: vscode.Uri,
  keyword: string,
  symbolContext: SymbolContext
): number {
  let score = 0;

  if (document.uri.toString() === currentUri.toString()) {
    score += 40;
  } else if (path.dirname(document.uri.fsPath) === path.dirname(currentUri.fsPath)) {
    score += 25;
  }

  if (symbolContext.isCall && keyword === 'func') {
    score += 100;
  }

  if (symbolContext.isCall && (keyword === 'let' || keyword === 'var')) {
    score -= 60;
  }

  if (symbolContext.isMemberAccess && (keyword === 'let' || keyword === 'var' || keyword === 'func')) {
    score += 10;
  }

  if (!symbolContext.isCall && (keyword === 'let' || keyword === 'var')) {
    score += 30;
  }

  return score;
}

async function findReferences(
  symbol: string,
  includeDeclaration: boolean,
  token: vscode.CancellationToken
): Promise<vscode.Location[]> {
  const files = await getSwiftFiles();
  const references: vscode.Location[] = [];
  const referenceRegex = new RegExp(`\\b${escapeRegex(symbol)}\\b`, 'g');

  for (const file of files) {
    if (token.isCancellationRequested) {
      return [];
    }

    const document = await vscode.workspace.openTextDocument(file);

    for (let lineIndex = 0; lineIndex < document.lineCount; lineIndex += 1) {
      const lineText = document.lineAt(lineIndex).text;
      const searchableText = maskStrings(stripLineComment(lineText));
      let match: RegExpExecArray | null;

      referenceRegex.lastIndex = 0;

      while ((match = referenceRegex.exec(searchableText))) {
        if (!includeDeclaration && isDeclarationLine(lineText, symbol)) {
          continue;
        }

        references.push(
          new vscode.Location(
            document.uri,
            new vscode.Range(lineIndex, match.index, lineIndex, match.index + symbol.length)
          )
        );
      }
    }
  }

  return references;
}

async function getSwiftFiles(currentUri?: vscode.Uri): Promise<vscode.Uri[]> {
  const files = await vscode.workspace.findFiles(SWIFT_GLOB, SWIFT_EXCLUDE_GLOB);

  return files.sort((left, right) => {
    if (currentUri && left.toString() === currentUri.toString()) {
      return -1;
    }

    if (currentUri && right.toString() === currentUri.toString()) {
      return 1;
    }

    return left.fsPath.localeCompare(right.fsPath);
  });
}

function getSymbolContext(document: vscode.TextDocument, position: vscode.Position): SymbolContext | undefined {
  const range = document.getWordRangeAtPosition(position, WORD_PATTERN);

  if (!range) {
    return undefined;
  }

  const symbol = document.getText(range);
  const lineText = document.lineAt(position.line).text;
  const afterSymbol = lineText.slice(range.end.character);
  const beforeSymbol = lineText.slice(0, range.start.character);

  return {
    symbol,
    range,
    isCall: /^\s*\(/.test(afterSymbol),
    isMemberAccess: /\.\s*$/.test(beforeSymbol)
  };
}

function isDeclarationLine(line: string, symbol: string): boolean {
  const match = DECLARATION_REGEX.exec(stripLineComment(line));
  return match?.groups?.symbol === symbol;
}

function stripLineComment(line: string): string {
  let isInString = false;

  for (let index = 0; index < line.length - 1; index += 1) {
    const character = line[index];
    const nextCharacter = line[index + 1];
    const previousCharacter = line[index - 1];

    if (character === '"' && previousCharacter !== '\\') {
      isInString = !isInString;
    }

    if (!isInString && character === '/' && nextCharacter === '/') {
      return line.slice(0, index);
    }
  }

  return line;
}

function maskStrings(line: string): string {
  return line.replace(/"(?:\\.|[^"\\])*"/g, (value) => ' '.repeat(value.length));
}

function compareLocations(left: vscode.Location, right: vscode.Location): number {
  const fileComparison = left.uri.fsPath.localeCompare(right.uri.fsPath);

  if (fileComparison !== 0) {
    return fileComparison;
  }

  return left.range.start.line - right.range.start.line || left.range.start.character - right.range.start.character;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
