<?php
declare(strict_types=1);

require_once __DIR__ . '/SqlGuard.php';

/**
 * Discuz! X3.5 `DB::*` (`discuz_database`) and `C::t()` (`discuz_table`)
 * compatibility layer backed by PDO prepared statements.
 *
 * Security & Compliance:
 *  - All `%s`, `%d`, `%f`, `%n` placeholders and `insert`/`update`/`delete` array
 *    values are bound via real PDO positional parameters (`?` + `$stmt->execute($params)`),
 *    never concatenated into SQL strings.
 *  - Ring-0 write guardrail blocks any write targeting Moiradi `mr_*` tables or
 *    protected read-only `pre_*` core compatibility views (`RING0_WRITE_BLOCKED`).
 */
final class DB
{
    private static ?PDO $pdo = null;
    private static string $tablePrefix = 'pre_';
    private static int $lastAffectedRows = 0;
    private static int|string $lastInsertId = 0;
    private static string $lastError = '';
    private static int $lastErrno = 0;

    /** @var list<string> Read-only Discuz! core compat views. */
    private const PROTECTED_CORE_TABLES = [
        'common_member',
        'common_member_count',
        'common_member_profile',
        'common_member_status',
        'common_member_field_forum',
        'common_member_field_home',
        'common_session',
        'common_usergroup',
        'common_setting',
        'forum_forum',
        'forum_thread',
        'forum_post',
        'forum_attachment',
        'home_notification',
        'ucenter_members',
    ];

    public static function init(?PDO $pdo, string $tablePrefix = 'pre_'): void
    {
        if (preg_match('/^[a-zA-Z0-9_]+$/', $tablePrefix) !== 1) {
            throw new InvalidArgumentException('Invalid table prefix.');
        }
        self::$pdo = $pdo;
        self::$tablePrefix = $tablePrefix;
        self::$lastAffectedRows = 0;
        self::$lastInsertId = 0;
        self::$lastError = '';
        self::$lastErrno = 0;
    }

    public static function initFromEnv(): void
    {
        if (self::$pdo !== null) {
            return;
        }
        $prefix = getenv('LEGACY_TABLE_PREFIX') ?: 'pre_';
        if (preg_match('/^[a-zA-Z0-9_]+$/', $prefix) === 1) {
            self::$tablePrefix = $prefix;
        }
        $host = getenv('DB_HOST') ?: '';
        $name = getenv('DB_NAME') ?: '';
        $user = getenv('DB_USER') ?: '';
        $pass = getenv('DB_PASSWORD') ?: '';
        $port = getenv('DB_PORT') ?: '3306';
        if ($host === '' || $name === '' || $user === '') {
            return;
        }
        $dsn = sprintf('mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4', $host, $port, $name);
        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ];
        if (defined('PDO::MYSQL_ATTR_MULTI_STATEMENTS')) {
            $options[PDO::MYSQL_ATTR_MULTI_STATEMENTS] = false;
        }
        self::$pdo = new PDO($dsn, $user, $pass, $options);
        // Match Discuz! X3.5 MySQL session compatibility: legacy plugins frequently use
        // non-aggregated SELECT columns with GROUP BY, which MySQL 8.x ONLY_FULL_GROUP_BY rejects.
        try {
            self::$pdo->exec("SET SESSION sql_mode = REPLACE(@@SESSION.sql_mode, 'ONLY_FULL_GROUP_BY', '')");
        } catch (Throwable) {
            // Non-MySQL drivers or restricted accounts
        }
    }

    public static function object(): ?PDO
    {
        self::initFromEnv();
        return self::$pdo;
    }

    public static function tablePrefix(): string
    {
        return self::$tablePrefix;
    }

    public static function table(string $table): string
    {
        if (preg_match('/^[a-zA-Z0-9_]+$/', $table) !== 1) {
            throw new InvalidArgumentException('Invalid SQL table identifier: ' . $table);
        }
        return self::$tablePrefix . $table;
    }

    /**
     * @param string|int|float|bool|array<mixed>|null $str
     * @return string|array<mixed>
     */
    public static function quote(string|int|float|bool|array|null $str, bool $noarray = false): string|array
    {
        if (is_array($str)) {
            if ($noarray) {
                return "''";
            }
            $out = [];
            foreach ($str as $k => $v) {
                $out[$k] = self::quote(is_scalar($v) || $v === null ? $v : '', true);
            }
            return $out;
        }
        if (is_bool($str)) {
            return $str ? '1' : '0';
        }
        if ($str === null) {
            return "''";
        }
        if (is_int($str) || is_float($str)) {
            return "'" . $str . "'";
        }
        if (self::$pdo !== null) {
            return self::$pdo->quote($str);
        }
        return "'" . str_replace(["\\", "'", "\0"], ["\\\\", "\\'", ''], $str) . "'";
    }

    /**
     * @param string|array<mixed> $field
     * @return string|array<mixed>
     */
    public static function quote_field(string|array $field): string|array
    {
        if (is_array($field)) {
            $out = [];
            foreach ($field as $k => $v) {
                $out[$k] = self::quote_field((string) $v);
            }
            return $out;
        }
        $clean = str_replace('`', '', $field);
        if (preg_match('/^[a-zA-Z0-9_.]+$/', $clean) !== 1) {
            throw new InvalidArgumentException('Invalid SQL field identifier: ' . $field);
        }
        return '`' . $clean . '`';
    }

    public static function limit(int $start, int $limit = 0): string
    {
        $limit = $limit > 0 ? $limit : 0;
        $start = $start > 0 ? $start : 0;
        if ($start > 0 && $limit > 0) {
            return ' LIMIT ' . $start . ', ' . $limit;
        }
        if ($limit > 0) {
            return ' LIMIT ' . $limit;
        }
        if ($start > 0) {
            return ' LIMIT ' . $start;
        }
        return '';
    }

    public static function order(string $field, string $order = 'ASC'): string
    {
        if ($field === '') {
            return '';
        }
        $dir = strtoupper($order) === 'ASC' || $order === '' ? 'ASC' : 'DESC';
        return self::quote_field($field) . ' ' . $dir;
    }

    public static function field(string $field, mixed $val, string $glue = '='): string
    {
        $quotedField = (string) self::quote_field($field);
        if (is_array($val)) {
            $glue = $glue === 'notin' ? 'notin' : 'in';
        } elseif ($glue === 'in') {
            $glue = '=';
        }

        return match ($glue) {
            '=', '>', '<', '<>', '<=', '>=' => $quotedField . $glue . (string) self::quote(is_scalar($val) || $val === null ? $val : '', true),
            '+', '-' => $quotedField . '=' . $quotedField . $glue . (string) self::quote((string) $val, true),
            '|', '&', '^', '&~' => $quotedField . '=' . $quotedField . $glue . (string) self::quote(is_scalar($val) ? $val : 0, true),
            'like' => $quotedField . ' LIKE(' . (string) self::quote((string) $val, true) . ')',
            'in', 'notin' => $quotedField . ($glue === 'notin' ? ' NOT' : '') . ' IN('
                . (is_array($val) && $val !== [] ? implode(',', (array) self::quote($val)) : "''") . ')',
            default => throw new InvalidArgumentException('Disallowed DB::field glue: ' . $glue),
        };
    }

    /**
     * @param array<string, mixed> $array
     */
    public static function implode(array $array, string $glue = ','): string
    {
        $parts = [];
        $sep = ' ' . trim($glue) . ' ';
        foreach ($array as $k => $v) {
            $parts[] = (string) self::quote_field((string) $k) . '=' . (string) self::quote(is_scalar($v) || $v === null ? $v : '', true);
        }
        return implode($sep, $parts);
    }

    /**
     * @param array<string, mixed> $array
     */
    public static function implode_field_value(array $array, string $glue = ','): string
    {
        return self::implode($array, $glue);
    }

    /**
     * Legacy string-returning `DB::format()` retained for plugins calling it directly.
     * Internal queries use `prepareFormatted()` with bound PDO parameters instead.
     *
     * @param list<mixed> $args
     */
    public static function format(string $sql, array $args): string
    {
        if ($args === []) {
            return $sql;
        }
        $idx = 0;
        return (string) preg_replace_callback('/%([tsdfni%])/', static function (array $m) use ($args, &$idx): string {
            $spec = $m[1];
            if ($spec === '%') {
                return '%';
            }
            if (!array_key_exists($idx, $args)) {
                throw new InvalidArgumentException('Missing SQL format argument at index ' . $idx);
            }
            $val = $args[$idx++];
            return match ($spec) {
                't' => self::table((string) $val),
                'd' => (string) (int) $val,
                'f' => (string) (float) $val,
                's' => (string) self::quote(is_scalar($val) || $val === null ? $val : '', true),
                'i' => (string) $val,
                'n' => is_array($val) && $val !== []
                    ? implode(',', array_map(static fn ($item) => is_int($item) ? (string) $item : (string) self::quote((string) $item, true), $val))
                    : '0',
                default => '',
            };
        }, $sql);
    }

    /**
     * Converts Discuz! `%t`, `%s`, `%d`, `%f`, `%n`, `%i` placeholders into a
     * parameterized PDO SQL string (`?`) and bound parameter list.
     *
     * @param list<mixed> $args
     * @return array{0: string, 1: list<mixed>}
     */
    public static function prepareFormatted(string $sql, array $args): array
    {
        if ($args === []) {
            return [$sql, []];
        }
        $idx = 0;
        $params = [];
        $preparedSql = (string) preg_replace_callback('/%([tsdfni%])/', static function (array $m) use ($args, &$idx, &$params): string {
            $spec = $m[1];
            if ($spec === '%') {
                return '%';
            }
            if (!array_key_exists($idx, $args)) {
                throw new InvalidArgumentException('Missing SQL format argument at index ' . $idx);
            }
            $val = $args[$idx++];
            switch ($spec) {
                case 't':
                    return self::table((string) $val);
                case 'd':
                    $params[] = (int) $val;
                    return '?';
                case 'f':
                    $params[] = (float) $val;
                    return '?';
                case 's':
                    $params[] = $val === null ? '' : (string) $val;
                    return '?';
                case 'i':
                    return (string) $val;
                case 'n':
                    if (!is_array($val) || $val === []) {
                        $params[] = 0;
                        return '?';
                    }
                    $placeholders = [];
                    foreach ($val as $item) {
                        $params[] = is_int($item) ? $item : (string) $item;
                        $placeholders[] = '?';
                    }
                    return implode(',', $placeholders);
                default:
                    return '';
            }
        }, $sql);

        return [$preparedSql, $params];
    }

    /**
     * Delegates SQL write/DDL enforcement to the AST-based `SqlGuard` (`phpmyadmin/sql-parser`).
     */
    public static function assertWriteAllowed(string $sql): void
    {
        SqlGuard::assertAllowed($sql, self::$tablePrefix, self::PROTECTED_CORE_TABLES);
    }

    /**
     * Executes a multi-statement Discuz! plugin DDL/DML block (used by `runquery()` in
     * plugin `install.php` / `upgrade.php` / `uninstall.php`). Splits and rewrites
     * `cdb_`/`pre_` table prefixes via `SqlGuard::splitAndRewriteStatements()` (AST-based)
     * and enforces Ring-0 write guardrails on every statement before executing.
     */
    public static function runquery(string $sql): int
    {
        self::initFromEnv();
        $statements = SqlGuard::splitAndRewriteStatements($sql, self::$tablePrefix, self::PROTECTED_CORE_TABLES);
        $executed = 0;
        foreach ($statements as $statement) {
            self::query($statement);
            $executed++;
        }
        return $executed;
    }

    /**
     * Executes a parameterized SQL statement with Discuz!-compatible return semantics:
     *  - `SELECT` / `SHOW` / `DESCRIBE`: returns `PDOStatement`
     *  - `UPDATE` / `DELETE`: returns affected row count (when `!$unbuffered`)
     *  - `INSERT` / `REPLACE`: returns last insert ID (when `!$unbuffered`)
     *
     * @param array<int, mixed>|string|null $arg
     */
    public static function query(
        string $sql,
        array|string|null $arg = [],
        bool $silent = false,
        bool $unbuffered = false
    ): PDOStatement|int|bool {
        self::initFromEnv();

        $params = [];
        if (is_array($arg) && $arg !== []) {
            [$sql, $params] = self::prepareFormatted($sql, array_values($arg));
        } elseif ($arg === 'SILENT') {
            $silent = true;
        } elseif ($arg === 'UNBUFFERED') {
            $unbuffered = true;
        }

        self::assertWriteAllowed($sql);

        if (self::$pdo === null) {
            throw new RuntimeException('DB connection is not initialized.');
        }

        try {
            $stmt = self::$pdo->prepare($sql);
            $stmt->execute($params);
            self::$lastError = '';
            self::$lastErrno = 0;
        } catch (PDOException $e) {
            self::$lastError = $e->getMessage();
            self::$lastErrno = (int) $e->getCode();
            if ($silent) {
                return false;
            }
            throw $e;
        }

        self::$lastAffectedRows = $stmt->rowCount();
        $trimmed = ltrim($sql);
        $spacePos = strpos($trimmed, ' ');
        $cmd = strtoupper($spacePos !== false ? substr($trimmed, 0, $spacePos) : $trimmed);

        if ($cmd === 'INSERT' || $cmd === 'REPLACE') {
            $id = self::$pdo->lastInsertId();
            self::$lastInsertId = is_numeric($id) ? (int) $id : $id;
            return $unbuffered ? true : self::$lastInsertId;
        }
        if ($cmd === 'UPDATE' || $cmd === 'DELETE') {
            return $unbuffered ? true : self::$lastAffectedRows;
        }
        return $stmt;
    }

    /**
     * @return array<string, mixed>|false
     */
    public static function fetch(PDOStatement|int|bool $resource, int $type = PDO::FETCH_ASSOC): array|false
    {
        if (!($resource instanceof PDOStatement)) {
            return false;
        }
        $row = $resource->fetch($type);
        return is_array($row) ? $row : false;
    }

    public static function result(PDOStatement|int|bool $resource, int $row = 0): mixed
    {
        if (!($resource instanceof PDOStatement)) {
            return false;
        }
        $rows = $resource->fetchAll(PDO::FETCH_NUM);
        return $rows[$row][0] ?? false;
    }

    public static function num_rows(PDOStatement|int|bool $resource): int
    {
        return $resource instanceof PDOStatement ? $resource->rowCount() : 0;
    }

    public static function free_result(PDOStatement|int|bool $resource): bool
    {
        if ($resource instanceof PDOStatement) {
            $resource->closeCursor();
            return true;
        }
        return false;
    }

    public static function insert_id(): int|string
    {
        return self::$lastInsertId;
    }

    public static function affected_rows(): int
    {
        return self::$lastAffectedRows;
    }

    public static function error(): string
    {
        return self::$lastError;
    }

    public static function errno(): int
    {
        return self::$lastErrno;
    }

    /**
     * Returns matching first row, or empty array `[]` if not found (matching Discuz! X3.5).
     *
     * @param list<mixed> $arg
     * @return array<string, mixed>
     */
    public static function fetch_first(string $sql, array $arg = [], bool $silent = false): array
    {
        $stmt = self::query($sql, $arg, $silent, false);
        if (!($stmt instanceof PDOStatement)) {
            return [];
        }
        $row = $stmt->fetch(PDO::FETCH_ASSOC);
        $stmt->closeCursor();
        return is_array($row) ? $row : [];
    }

    /**
     * Returns all rows, optionally indexed by `$keyfield` (matching Discuz! X3.5).
     *
     * @param list<mixed> $arg
     * @return array<int|string, array<string, mixed>>
     */
    public static function fetch_all(
        string $sql,
        array $arg = [],
        string $keyfield = '',
        bool $silent = false
    ): array {
        $stmt = self::query($sql, $arg, $silent, false);
        if (!($stmt instanceof PDOStatement)) {
            return [];
        }
        $data = [];
        while ($row = $stmt->fetch(PDO::FETCH_ASSOC)) {
            if ($keyfield !== '' && isset($row[$keyfield])) {
                $data[$row[$keyfield]] = $row;
            } else {
                $data[] = $row;
            }
        }
        $stmt->closeCursor();
        return $data;
    }

    /**
     * @param list<mixed> $arg
     */
    public static function result_first(string $sql, array $arg = [], bool $silent = false): mixed
    {
        $stmt = self::query($sql, $arg, $silent, false);
        if (!($stmt instanceof PDOStatement)) {
            return false;
        }
        $val = $stmt->fetchColumn(0);
        $stmt->closeCursor();
        return $val;
    }

    /**
     * Parameterized INSERT / REPLACE (binds all values via PDO `?`).
     *
     * @param array<string, mixed> $data
     */
    public static function insert(
        string $table,
        array $data,
        bool $returnInsertId = false,
        bool $replace = false,
        bool $silent = false
    ): int|string|bool {
        if ($data === []) {
            return false;
        }
        self::initFromEnv();
        if (self::$pdo === null) {
            throw new RuntimeException('DB connection is not initialized.');
        }

        $fullTable = self::table($table);
        $cols = [];
        $placeholders = [];
        $params = [];
        foreach ($data as $k => $v) {
            $cols[] = (string) self::quote_field((string) $k);
            $placeholders[] = '?';
            $params[] = $v;
        }
        $cmd = $replace ? 'REPLACE INTO' : 'INSERT INTO';
        $sql = $cmd . ' ' . $fullTable . ' (' . implode(', ', $cols) . ') VALUES (' . implode(', ', $placeholders) . ')';
        self::assertWriteAllowed($sql);

        try {
            $stmt = self::$pdo->prepare($sql);
            $stmt->execute($params);
            self::$lastAffectedRows = $stmt->rowCount();
            $id = self::$pdo->lastInsertId();
            self::$lastInsertId = is_numeric($id) ? (int) $id : $id;
            return $returnInsertId ? self::$lastInsertId : true;
        } catch (PDOException $e) {
            self::$lastError = $e->getMessage();
            self::$lastErrno = (int) $e->getCode();
            if ($silent) {
                return false;
            }
            throw $e;
        }
    }

    /**
     * Parameterized UPDATE (binds set values and array conditions via PDO `?`).
     *
     * @param array<string, mixed> $data
     * @param array<string, mixed>|string $condition
     */
    public static function update(
        string $table,
        array $data,
        array|string $condition = '',
        mixed $unbuffered = false,
        mixed $lowPriority = false
    ): int|bool {
        if ($data === []) {
            return false;
        }
        self::initFromEnv();
        if (self::$pdo === null) {
            throw new RuntimeException('DB connection is not initialized.');
        }

        $fullTable = self::table($table);
        $sets = [];
        $params = [];
        foreach ($data as $k => $v) {
            $sets[] = (string) self::quote_field((string) $k) . ' = ?';
            $params[] = $v;
        }

        [$whereSql, $whereParams] = self::buildConditionPrepared($condition, true);
        $params = array_merge($params, $whereParams);

        $isMysql = self::$pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'mysql';
        $cmd = ($lowPriority && $isMysql) ? 'UPDATE LOW_PRIORITY ' : 'UPDATE ';
        $sql = $cmd . $fullTable . ' SET ' . implode(', ', $sets) . ' WHERE ' . $whereSql;
        self::assertWriteAllowed($sql);

        $stmt = self::$pdo->prepare($sql);
        $stmt->execute($params);
        self::$lastAffectedRows = $stmt->rowCount();
        return $unbuffered ? true : self::$lastAffectedRows;
    }

    /**
     * Parameterized DELETE matching Discuz! signature (rejects empty `$condition`,
     * supports `['where' => ..., 'arg' => ...]` and array conditions bound via `?`).
     *
     * @param array<string, mixed>|string $condition
     */
    public static function delete(
        string $table,
        array|string $condition,
        int $limit = 0,
        bool $unbuffered = true
    ): int|bool {
        if ($condition === '' || $condition === []) {
            return false;
        }
        self::initFromEnv();
        if (self::$pdo === null) {
            throw new RuntimeException('DB connection is not initialized.');
        }

        $fullTable = self::table($table);
        [$whereSql, $whereParams] = self::buildConditionPrepared($condition, false);
        $limitSql = $limit > 0 ? ' LIMIT ' . $limit : '';
        $sql = 'DELETE FROM ' . $fullTable . ' WHERE ' . $whereSql . $limitSql;
        self::assertWriteAllowed($sql);

        $stmt = self::$pdo->prepare($sql);
        $stmt->execute($whereParams);
        self::$lastAffectedRows = $stmt->rowCount();
        return $unbuffered ? true : self::$lastAffectedRows;
    }

    /**
     * @param array<string, mixed>|string $condition
     * @return array{0: string, 1: list<mixed>}
     */
    private static function buildConditionPrepared(array|string $condition, bool $allowEmptyMatchAll): array
    {
        if (is_string($condition)) {
            if (trim($condition) === '') {
                return [$allowEmptyMatchAll ? '1=1' : '1=0', []];
            }
            return [$condition, []];
        }
        if ($condition === []) {
            return [$allowEmptyMatchAll ? '1=1' : '1=0', []];
        }
        if (count($condition) === 2 && isset($condition['where'], $condition['arg']) && is_string($condition['where']) && is_array($condition['arg'])) {
            return self::prepareFormatted($condition['where'], array_values($condition['arg']));
        }
        $parts = [];
        $params = [];
        foreach ($condition as $k => $v) {
            $parts[] = (string) self::quote_field((string) $k) . ' = ?';
            $params[] = $v;
        }
        return [implode(' AND ', $parts), $params];
    }
}

/**
 * Discuz! X3.5 `discuz_table` base class (extended by legacy plugin table models
 * and used directly by `C::t()`).
 */
class discuz_table
{
    protected string $_table = '';
    protected string $_pk = '';

    /**
     * @param array{table?: string, pk?: string} $para
     */
    public function __construct(array $para = [])
    {
        if (isset($para['table'])) {
            $this->_table = $para['table'];
        }
        if (isset($para['pk'])) {
            $this->_pk = $para['pk'];
        }
    }

    public function getTable(): string
    {
        return $this->_table;
    }

    public function setTable(string $name): string
    {
        $this->_table = $name;
        return $this->_table;
    }

    public function count(): int
    {
        return (int) DB::result_first('SELECT COUNT(*) FROM %t', [$this->_table]);
    }

    /**
     * @return array<string, mixed>
     */
    public function fetch(int|string $id, bool $forceFromDb = false): array
    {
        if ($this->_pk === '') {
            throw new RuntimeException('Table ' . $this->_table . ' has no PRIMARY KEY defined.');
        }
        return DB::fetch_first(
            'SELECT * FROM %t WHERE ' . (string) DB::quote_field($this->_pk) . ' = %s LIMIT 1',
            [$this->_table, (string) $id]
        );
    }

    /**
     * @param list<int|string> $ids
     * @return array<int|string, array<string, mixed>>
     */
    public function fetch_all(array $ids, bool $forceFromDb = false): array
    {
        if ($ids === [] || $this->_pk === '') {
            return [];
        }
        return DB::fetch_all(
            'SELECT * FROM %t WHERE ' . (string) DB::quote_field($this->_pk) . ' IN (%n)',
            [$this->_table, $ids],
            $this->_pk
        );
    }

    /**
     * @return array<int|string, array<string, mixed>>
     */
    public function range(int $start = 0, int $limit = 0, string $sort = ''): array
    {
        $orderSql = ($sort !== '' && $this->_pk !== '') ? ' ORDER BY ' . DB::order($this->_pk, $sort) : '';
        return DB::fetch_all(
            'SELECT * FROM %t' . $orderSql . DB::limit($start, $limit),
            [$this->_table],
            $this->_pk
        );
    }

    /**
     * @param array<string, mixed> $data
     */
    public function insert(
        array $data,
        bool $returnInsertId = false,
        bool $replace = false,
        bool $silent = false
    ): int|string|bool {
        return DB::insert($this->_table, $data, $returnInsertId, $replace, $silent);
    }

    /**
     * @param int|string|list<int|string> $val
     * @param array<string, mixed> $data
     */
    public function update(
        int|string|array $val,
        array $data,
        mixed $unbuffered = false,
        mixed $lowPriority = false
    ): int|bool {
        if ($data === [] || $this->_pk === '') {
            return false;
        }
        // `common_member_status` is a read-only Ring-0 compatibility view; cosmetic presence
        // timestamp bumps (`lastvisit`/`lastactivity`) are handled by Ring-0 AuthService.
        if ($this->_table === 'common_member_status') {
            $cosmeticCols = ['lastvisit' => true, 'lastactivity' => true, 'lastip' => true, 'port' => true, 'lastpost' => true, 'invisible' => true];
            $allCosmetic = true;
            foreach (array_keys($data) as $col) {
                if (!isset($cosmeticCols[strtolower((string) $col)])) {
                    $allCosmetic = false;
                    break;
                }
            }
            if ($allCosmetic) {
                return 1;
            }
        }
        $cond = is_array($val)
            ? ['where' => (string) DB::quote_field($this->_pk) . ' IN (%n)', 'arg' => [$val]]
            : [$this->_pk => $val];
        return DB::update($this->_table, $data, $cond, $unbuffered, $lowPriority);
    }

    /**
     * @param int|string|list<int|string> $val
     */
    public function clear_cache(mixed $ids = null): void
    {
        // Per-request shim; cache invalidation is handled via SideEffectCollector.
    }

    /**
     * @param list<int|string> $uids
     * @return array<int, string>
     */
    public function fetch_all_username_by_uid(array $uids): array
    {
        if ($uids === []) {
            return [];
        }
        $rows = DB::fetch_all('SELECT uid, username FROM %t WHERE uid IN (%n)', [$this->_table, $uids]);
        $out = [];
        foreach ($rows as $row) {
            if (isset($row['uid'], $row['username'])) {
                $out[(int) $row['uid']] = (string) $row['username'];
            }
        }
        return $out;
    }

    /** @return array<string, mixed> */
    public function fetch_by_username(string $username): array
    {
        if ($username === '') {
            return [];
        }
        return DB::fetch_first('SELECT * FROM %t WHERE username=%s', [$this->_table, $username]);
    }

    public function fetch_uid_by_username(string $username): int
    {
        $row = $this->fetch_by_username($username);
        return isset($row['uid']) ? (int) $row['uid'] : 0;
    }

    /**
     * @param int|string|list<int|string> $ids
     * @param array<string, int|float> $data
     */
    public function increase(int|string|array $ids, array $data): void
    {
        // Core member_count mutations are guarded by Ring-0 write policy; safe no-op shim.
    }

    public function delete(int|string|array $val, bool $unbuffered = false): int|bool
    {
        if ($this->_pk === '') {
            return false;
        }
        $cond = is_array($val)
            ? ['where' => (string) DB::quote_field($this->_pk) . ' IN (%n)', 'arg' => [$val]]
            : [$this->_pk => $val];
        return DB::delete($this->_table, $cond, 0, $unbuffered);
    }
}

/**
 * Discuz! X3.5 `C::t($name)` table factory supporting both core tables and
 * `#plugin_id#table_name` plugin table models.
 */
final class C
{
    /** @var array<string, discuz_table> */
    private static array $instances = [];

    public static function memory(): object
    {
        $obj = new stdClass();
        $obj->type = '';
        return $obj;
    }

    /** @var array<string, string> Known primary keys for standard Discuz! tables. */
    private const KNOWN_PKS = [
        'common_member' => 'uid',
        'common_member_count' => 'uid',
        'common_member_profile' => 'uid',
        'common_member_status' => 'uid',
        'common_member_field_forum' => 'uid',
        'common_member_field_home' => 'uid',
        'common_setting' => 'skey',
        'common_usergroup' => 'groupid',
        'forum_forum' => 'fid',
        'forum_thread' => 'tid',
        'forum_post' => 'pid',
        'forum_attachment' => 'aid',
        'home_notification' => 'id',
    ];

    public static function t(string $name): discuz_table
    {
        if (isset(self::$instances[$name])) {
            return self::$instances[$name];
        }

        // Plugin table syntax: C::t('#plugin_id#table_name')
        if (str_starts_with($name, '#')) {
            if (preg_match('/^#([a-zA-Z0-9_]+)#([a-zA-Z0-9_]+)$/', $name, $m) !== 1) {
                throw new InvalidArgumentException('Invalid plugin table identifier: ' . $name);
            }
            $pluginId = $m[1];
            $tableName = $m[2];
            $legacyRoot = (string) ($GLOBALS['__MOIRADI_LEGACY_ROOT'] ?? getenv('MOIRADI_LEGACY_ROOT') ?: '');
            $className = 'table_' . $tableName;
            if ($legacyRoot !== '') {
                $realRoot = realpath($legacyRoot);
                $classFile = rtrim($legacyRoot, '/') . '/source/plugin/' . $pluginId . '/table/table_' . $tableName . '.php';
                $realClass = is_file($classFile) ? realpath($classFile) : false;
                if (
                    $realRoot !== false &&
                    $realClass !== false &&
                    str_starts_with($realClass, $realRoot . DIRECTORY_SEPARATOR)
                ) {
                    require_once $realClass;
                    if (class_exists($className, false)) {
                        /** @var discuz_table $instance */
                        $instance = new $className();
                        self::$instances[$name] = $instance;
                        return $instance;
                    }
                }
            }
            $proxy = new discuz_table(['table' => $tableName, 'pk' => 'id']);
            self::$instances[$name] = $proxy;
            return $proxy;
        }

        $pk = self::KNOWN_PKS[$name] ?? 'id';
        $proxy = new discuz_table(['table' => $name, 'pk' => $pk]);
        self::$instances[$name] = $proxy;
        return $proxy;
    }

    public static function reset(): void
    {
        self::$instances = [];
    }
}
