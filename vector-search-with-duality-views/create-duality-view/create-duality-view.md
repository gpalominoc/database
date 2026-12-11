# Lab 4: Expose Hybrid Movie Data with a Duality View

## Introduction

A movie-discovery application needs complete JSON documents, while its database stores identifiers, title, and year in relational columns. The descriptive attributes and E5-base embedding reside in JSON, and E5-small remains in a relational vector column. The application should not need to assemble these pieces itself.

Create a JSON-relational duality view that maps the relational movie fields and JSON attributes into one document. The underlying `MOVIES` table remains the system of record. Search the view by meaning, inspect its execution plan, and combine indexed semantic retrieval with filters. This pattern suits catalogs and retrieval applications that need JSON responses over hybrid storage.

Estimated Time: 25 minutes

### Objectives

- Map relational movie fields and JSON attributes into one duality-view document.
- Search E5-base vectors stored inside the JSON attributes.
- Inspect the execution plan for the function-based HNSW index.
- Combine relational and JSON filters with semantic retrieval.

## Task 1: Create the movie duality view

1. Map the relational fields and movie attributes into a JSON document.

    ```sql
    <copy>
    CREATE OR REPLACE JSON RELATIONAL DUALITY VIEW movies_dv AS
    SELECT JSON {
        '_id': id,
        'movie_id': movie_id,
        'title': title,
        'year': year,
        'movie': data
    }
    FROM movies
    WITH UPDATE INSERT DELETE;
    </copy>
    ```

    The top-level `_id`, `movie_id`, `title`, and `year` map to relational columns. `movie` maps to the JSON column, including its summary, genre, crew, and `embedding_e5_base` value. The view assembles this document from the stored row.

2. Inspect one document returned by the view.

    ```sql
    <copy>
    SELECT JSON_SERIALIZE(data RETURNING CLOB PRETTY) AS movie_document
    FROM movies_dv
    FETCH FIRST 1 ROW ONLY;
    </copy>
    ```

    The E5-base vector is available at `$.movie.embedding_e5_base`. The view leaves the relational E5-small embedding out of its document shape.

## Task 2: Search through the duality view

1. Query `MOVIES_DV` directly and return the five nearest movie documents.

    ```sql
    <copy>
    SELECT JSON_SERIALIZE(m.data RETURNING CLOB PRETTY) AS movie_document
    FROM movies_dv m
    ORDER BY VECTOR_DISTANCE(
               JSON_VALUE(m.data, '$.movie.embedding_e5_base' RETURNING VECTOR),
               VECTOR_EMBEDDING(
                 MULTILINGUAL_E5_BASE
                 USING 'a team of heroes working together to protect others' AS data
               ),
               COSINE
             )
    FETCH APPROX FIRST 5 ROWS ONLY
    WITH TARGET ACCURACY 90;
    </copy>
    ```

    `JSON_VALUE(... RETURNING VECTOR)` extracts the nested E5-base vector. The duality-view mapping exposes the same stored JSON field indexed in Lab 3. Keep the return type consistent with the index expression, without adding dimensions or an element format to this expression.

## Task 3: Inspect the execution plan

1. Generate the estimated execution plan for the same query.

    `EXPLAIN PLAN FOR` records the optimizer's planned operations without executing the search. Use it to check whether the query through the view can use the function-based HNSW index on the base table.

    ```sql
    <copy>
    EXPLAIN PLAN FOR
    SELECT JSON_SERIALIZE(m.data RETURNING CLOB PRETTY) AS movie_document
    FROM movies_dv m
    ORDER BY VECTOR_DISTANCE(
               JSON_VALUE(m.data, '$.movie.embedding_e5_base' RETURNING VECTOR),
               VECTOR_EMBEDDING(
                 MULTILINGUAL_E5_BASE
                 USING 'a team of heroes working together to protect others' AS data
               ),
               COSINE
             )
    FETCH APPROX FIRST 5 ROWS ONLY
    WITH TARGET ACCURACY 90;
    </copy>
    ```

2. Display the execution plan.

    ```sql
    <copy>
    SELECT *
    FROM TABLE(DBMS_XPLAN.DISPLAY);
    </copy>
    ```

    Look for a vector index operation that references `SUMMARY_BASE_VEC_IDX`. That identifies the HNSW access path; a full scan followed by a distance sort does not demonstrate vector-index use. The optimizer must map the nested view path to the indexed `JSON_VALUE(DATA, '$.embedding_e5_base' RETURNING VECTOR)` expression.

    If the plan does not show the index, verify that Lab 3 completed index creation and that the JSON path, return type, cosine metric, and approximate fetch match the examples. An estimated plan shows the chosen access path, not measured execution time.

## Task 4: Combine semantic search with filters

1. Filter the indexed base-table search and retrieve movie fields through the duality view.

    The subquery applies the relational year filter and JSON genre filter, then ranks the E5-base JSON vectors. Its extraction expression matches the function-based HNSW index. The outer query reads `MOVIES_DV` and matches the document identifier as `VARCHAR2(255)`.

    ```sql
    <copy>
    WITH nearest_movies AS (
      SELECT m.id
      FROM movies m
      WHERE m.year >= 2000
        AND JSON_EXISTS(m.data, '$.genre[*]?(@ == "Action")')
      ORDER BY VECTOR_DISTANCE(
                 JSON_VALUE(m.data, '$.embedding_e5_base' RETURNING VECTOR),
                 VECTOR_EMBEDDING(
                   MULTILINGUAL_E5_BASE
                   USING 'a team of heroes working together to protect others' AS data
                 ),
                 COSINE
               )
      FETCH APPROX FIRST 5 ROWS ONLY
      WITH TARGET ACCURACY 90
    )
    SELECT JSON_VALUE(d.data, '$.movie_id' RETURNING NUMBER) AS movie_id,
           JSON_VALUE(d.data, '$.title' RETURNING VARCHAR2(500)) AS title,
           JSON_VALUE(d.data, '$.year' RETURNING NUMBER) AS year,
           JSON_QUERY(d.data, '$.movie.genre' RETURNING CLOB) AS genre
    FROM movies_dv d
    JOIN nearest_movies n
      ON JSON_VALUE(d.data, '$._id' RETURNING VARCHAR2(255)) = n.id;
    </copy>
    ```

    The results combine relational movie fields and JSON attributes through one document interface. The vector distance determines the candidate ranking and stays out of the returned fields.

## Acknowledgements

* **Author** - Gael Palomino
* **Last Updated By/Date** - Gael Palomino, December 2026
