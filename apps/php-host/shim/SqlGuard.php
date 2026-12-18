<?php
declare(strict_types=1);

$autoloadPath = __DIR__ . '/../vendor/autoload.php';
if (is_file($autoloadPath)) {
    require_once $autoloadPath;
}

use PhpMyAdmin\SqlParser\Lexer;
use PhpMyAdmin\SqlParser\Parser;
use PhpMyAdmin\SqlParser\Statement;
use PhpMyAdmin\SqlParser\Statements\AlterStatement;
use PhpMyAdmin\SqlParser\Statements\CallStatement;
use PhpMyAdmin\SqlParser\Statements\CreateStatement;
use PhpMyAdmin\SqlParser\Statements\DeleteStatement;
use PhpMyAdmin\SqlParser\Statements\DropStatement;
use PhpMyAdmin\SqlParser\Statements\ExplainStatement;
use PhpMyAdmin\SqlParser\Statements\InsertStatement;
use PhpMyAdmin\SqlParser\Statements\LoadStatement;
use PhpMyAdmin\SqlParser\Statements\RenameStatement;
use PhpMyAdmin\SqlParser\Statements\ReplaceStatement;
use PhpMyAdmin\SqlParser\Statements\SelectStatement;
use PhpMyAdmin\SqlParser\Statements\ShowStatement;
use PhpMyAdmin\SqlParser\Statements\TruncateStatement;
use PhpMyAdmin\SqlParser\Statements\UpdateStatement;
use PhpMyAdmin\SqlParser\Statements\WithStatement;
use PhpMyAdmin\SqlParser\Token;
use PhpMyAdmin\SqlParser\Utils\Query;

/**
 * AST-based MySQL query guardrail powered by `phpmyadmin/sql-parser`.
 *
 * Parses every SQL statement from legacy Discuz! PHP code into a real MySQL AST
 * (zero regex SQL parsing) and enforces Ring-0 / core view write isolation:
 *  - Fail-closed on lexer/parser errors and multi-statement queries (`;`).
 *  - Blocks MySQL conditional comments, `INTO OUTFILE`/`DUMPFILE`,
 *    `LOAD DATA`, `LOAD_FILE()`, `CALL`, and privilege statements (`GRANT`/`REVOKE`).
 *  - Blocks any write/DDL statement (`INSERT`, `UPDATE`, `DELETE`, `REPLACE`, `ALTER`,
 *    `DROP`, `TRUNCATE`, `CREATE`, `RENAME`, including inside `WITH` CTEs) targeting
 *    any Moiradi `mr_*` table or protected read-only `pre_*` core compatibility view.
 */
final class SqlGuard
{
    /**
     * @param list<string> $protectedCoreTables Unprefixed Discuz! core table names (e.g. `common_member`).
     */
    public static function assertAllowed(
        string $sql,
        string $tablePrefix,
        array $protectedCoreTables
    ): void {
        if (!class_exists(Parser::class)) {
            throw new RuntimeException('RING0_WRITE_BLOCKED: SQL parser dependency (phpmyadmin/sql-parser) is not installed.');
        }

        $lexer = new Lexer($sql);
        if ($lexer->errors !== []) {
            throw new RuntimeException('RING0_WRITE_BLOCKED: Malformed SQL rejected by lexer.');
        }

        // 1. Token-level security checks (real MySQL token types, never matching inside TYPE_STRING)
        $tokens = $lexer->list->tokens;
        $tokenCount = count($tokens);
        for ($i = 0; $i < $tokenCount; $i++) {
            $tok = $tokens[$i];
            if ($tok->type === Token::TYPE_COMMENT && is_string($tok->token) && str_starts_with($tok->token, '/*!')) {
                throw new RuntimeException('RING0_WRITE_BLOCKED: MySQL conditional SQL comments are forbidden.');
            }
            if (
                ($tok->type === Token::TYPE_KEYWORD || $tok->type === Token::TYPE_NONE) &&
                is_string($tok->value) &&
                strcasecmp($tok->value, 'LOAD_FILE') === 0
            ) {
                throw new RuntimeException('RING0_WRITE_BLOCKED: LOAD_FILE() is forbidden.');
            }
        }

        // 2. Full AST parse (fail-closed on syntax errors or multi-statements)
        $parser = new Parser($lexer->list);
        if ($parser->errors !== []) {
            throw new RuntimeException('RING0_WRITE_BLOCKED: Unparseable or disallowed SQL syntax.');
        }
        if (count($parser->statements) !== 1) {
            throw new RuntimeException('RING0_WRITE_BLOCKED: Exactly one SQL statement is permitted per query.');
        }

        $stmt = $parser->statements[0];
        self::inspectStatement($stmt, $tokens, $tablePrefix, $protectedCoreTables);
    }

    /**
     * Parses a multi-statement Discuz! plugin DDL/DML script (used by `runquery()` in
     * `install.php` / `upgrade.php` / `uninstall.php`) using `phpmyadmin/sql-parser`'s AST,
     * rewrites `cdb_` and `pre_` identifier prefixes (never touching string literals),
     * validates every statement against Ring-0 / protected core view write rules, and
     * returns the list of safe individual SQL statements.
     *
     * @param list<string> $protectedCoreTables
     * @return list<string>
     */
    public static function splitAndRewriteStatements(
        string $sql,
        string $tablePrefix,
        array $protectedCoreTables
    ): array {
        if (!class_exists(Parser::class)) {
            throw new RuntimeException('RING0_WRITE_BLOCKED: SQL parser dependency (phpmyadmin/sql-parser) is not installed.');
        }
        if (trim($sql) === '') {
            return [];
        }

        $lexer = new Lexer($sql);
        if ($lexer->errors !== []) {
            throw new RuntimeException('RING0_WRITE_BLOCKED: Malformed SQL rejected by lexer.');
        }

        foreach ($lexer->list->tokens as $tok) {
            if ($tok->type === Token::TYPE_COMMENT && is_string($tok->token) && str_starts_with($tok->token, '/*!')) {
                throw new RuntimeException('RING0_WRITE_BLOCKED: MySQL conditional SQL comments are forbidden.');
            }
            if (
                ($tok->type === Token::TYPE_KEYWORD || $tok->type === Token::TYPE_NONE) &&
                is_string($tok->value) &&
                strcasecmp($tok->value, 'LOAD_FILE') === 0
            ) {
                throw new RuntimeException('RING0_WRITE_BLOCKED: LOAD_FILE() is forbidden.');
            }
            // Rewrite legacy `cdb_` / `pre_` table identifier prefixes strictly on identifier tokens
            if ($tok->type === Token::TYPE_NONE || $tok->type === Token::TYPE_SYMBOL) {
                if (
                    is_string($tok->value) &&
                    (str_starts_with(strtolower($tok->value), 'cdb_') || str_starts_with(strtolower($tok->value), 'pre_'))
                ) {
                    $newVal = $tablePrefix . substr($tok->value, 4);
                    $tok->value = $newVal;
                    $tok->token = is_string($tok->token) && str_starts_with($tok->token, '`')
                        ? '`' . $newVal . '`'
                        : $newVal;
                }
            }
        }

        $parser = new Parser($lexer->list);
        if ($parser->errors !== []) {
            throw new RuntimeException('RING0_WRITE_BLOCKED: Unparseable or disallowed SQL syntax.');
        }

        $statements = [];
        foreach ($parser->statements as $stmt) {
            $built = trim($stmt->build());
            if ($built === '') {
                continue;
            }
            // Re-validate each individual statement through the full Ring-0 AST guardrail
            self::assertAllowed($built, $tablePrefix, $protectedCoreTables);
            $statements[] = $built;
        }

        return $statements;
    }

    /**
     * @param list<Token> $tokens
     * @param list<string> $protectedCoreTables
     */
    private static function inspectStatement(
        Statement $stmt,
        array $tokens,
        string $tablePrefix,
        array $protectedCoreTables
    ): void {
        // Unwrap CTE (`WITH ... SELECT/DELETE/UPDATE`)
        if ($stmt instanceof WithStatement) {
            foreach ($stmt->withers as $wither) {
                foreach ($wither->statement->statements as $cteSub) {
                    self::inspectStatement($cteSub, $wither->statement->list->tokens, $tablePrefix, $protectedCoreTables);
                }
            }
            if ($stmt->cteStatementParser === null || count($stmt->cteStatementParser->statements) !== 1) {
                throw new RuntimeException('RING0_WRITE_BLOCKED: Invalid CTE statement.');
            }
            self::inspectStatement(
                $stmt->cteStatementParser->statements[0],
                $stmt->cteStatementParser->list->tokens,
                $tablePrefix,
                $protectedCoreTables
            );
            return;
        }

        // Pure read statements: allowed unless exporting (`INTO OUTFILE` / `INTO DUMPFILE`)
        if ($stmt instanceof SelectStatement) {
            $flags = Query::getFlags($stmt);
            if ($stmt->into !== null || !empty($flags['is_export'])) {
                throw new RuntimeException('RING0_WRITE_BLOCKED: SELECT INTO export clauses are forbidden.');
            }
            return;
        }
        if ($stmt instanceof ShowStatement || $stmt instanceof ExplainStatement) {
            return;
        }

        // Always-forbidden dangerous statements
        if ($stmt instanceof LoadStatement || $stmt instanceof CallStatement) {
            throw new RuntimeException('RING0_WRITE_BLOCKED: Disallowed SQL statement type.');
        }

        // Write / DDL statements: allow ONLY when targeting non-protected plugin tables
        $isKnownWriteOrDdl =
            $stmt instanceof InsertStatement ||
            $stmt instanceof UpdateStatement ||
            $stmt instanceof DeleteStatement ||
            $stmt instanceof ReplaceStatement ||
            $stmt instanceof AlterStatement ||
            $stmt instanceof DropStatement ||
            $stmt instanceof TruncateStatement ||
            $stmt instanceof CreateStatement ||
            $stmt instanceof RenameStatement;

        if (!$isKnownWriteOrDdl) {
            throw new RuntimeException('RING0_WRITE_BLOCKED: Unsupported or restricted SQL statement type: ' . get_class($stmt));
        }

        $protectedSet = [];
        $lowerPrefix = strtolower($tablePrefix);
        foreach ($protectedCoreTables as $coreTable) {
            $protectedSet[$lowerPrefix . strtolower($coreTable)] = true;
        }

        // Inspect all tables extracted by phpmyadmin/sql-parser's AST utility
        foreach (Query::getTables($stmt) as $rawTableRef) {
            self::assertTableNameWritable($rawTableRef, $protectedSet);
        }

        // Defense in depth: also inspect all non-string identifier tokens inside the write statement
        // (covers DDL targets like `DROP TABLE mr_sessions` where Query::getTables() may return empty)
        foreach ($tokens as $tok) {
            if ($tok->type !== Token::TYPE_NONE && $tok->type !== Token::TYPE_SYMBOL) {
                continue;
            }
            if (!is_string($tok->value) || $tok->value === '') {
                continue;
            }
            self::assertTableNameWritable($tok->value, $protectedSet);
        }
    }

    /**
     * @param array<string, true> $protectedSet
     */
    private static function assertTableNameWritable(string $rawTableRef, array $protectedSet): void
    {
        // Strip backticks and handle schema-qualified `db`.`table`
        $cleaned = str_replace('`', '', trim($rawTableRef));
        if ($cleaned === '') {
            return;
        }
        $dotPos = strrpos($cleaned, '.');
        $tableName = strtolower($dotPos !== false ? substr($cleaned, $dotPos + 1) : $cleaned);

        if (str_starts_with($tableName, 'mr_')) {
            throw new RuntimeException(
                'RING0_WRITE_BLOCKED: Direct writes to Moiradi table "' . $tableName . '" are forbidden from PHP.'
            );
        }
        if (isset($protectedSet[$tableName])) {
            throw new RuntimeException(
                'RING0_WRITE_BLOCKED: Direct writes to protected core view "' . $tableName . '" are forbidden.'
            );
        }
    }
}
