# ADR-0143: Lombok writes the server's plain Java

- Status: Accepted
- Date: 2026-12-31
- Decided by: the owner, on 2026-12-31, on the question how far to cut the code without losing a feature or its readability: "Safe cut plus Lombok".
- Changes: CONVENTIONS §10; `server/pom.xml` (Lombok and `lombok-mapstruct-binding` as annotation processors, neither in the jar)

## Context

Some 480 classes of the server had a constructor that only assigned its parameters to the fields of the same names, and some 140 a logger declared in the same line. Every new dependency of such a class was written in three places. Records that copy themselves with one field changed listed all their fields, in order, up to 35 of them: a mistake in that order compiles when two neighbours have one type.

## Decision

**Lombok writes these parts, and only these:**

| Annotation | In place of |
|---|---|
| `@RequiredArgsConstructor` | A constructor that only assigns its fields |
| `@Slf4j` | The class's own logger |
| `@Getter`, on a field | A getter that only returns the field |
| `@Builder(toBuilder = true, access = PRIVATE)`, on a record | The copies a record makes of itself with some fields changed; its own named methods (`withShadow`, `asTestOf`) stay its API |

1. **A constructor that does more stays written out**: one that reads a property, checks an argument or builds an object.
2. **No annotation that hides behaviour**: no `@Data`, `@EqualsAndHashCode`, `@SneakyThrows`, `@Synchronized` or `val`. A value is a record.
3. **Lombok is for the compiler alone**: its scope is `provided`, and the Spring Boot plugin leaves it out of the jar.

## Consequences

- About 2,700 lines of Java are gone, and a new dependency is one line.
- An IDE needs its Lombok support switched on (IntelliJ IDEA and VS Code's Java extension bring it with them).
- A new JDK can need a new Lombok before the server compiles with it. Taking Lombok out again is mechanical: `delombok` writes the code it stands for.

## Alternatives

- **Records for the services**: a Spring bean behind a proxy can't be a record, since a record is final.
- **Writing it out as before**: what we had, with the repetition it brings.
