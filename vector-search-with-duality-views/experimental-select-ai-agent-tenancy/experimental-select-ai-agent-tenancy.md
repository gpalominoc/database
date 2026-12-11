# Lab 5: Build a Movie Agent

## Introduction

A movie fan may remember a theme before a title: "heroes working together against an alien threat." In Lab 4, you searched for requests like this through `MOVIES_DV`. Now you will build an assistant that finds relevant movies and explains its recommendations in everyday language.

Two models support the assistant. `MULTILINGUAL_E5_BASE` turns the question into a vector. A database function uses that vector to retrieve matching movie documents through the duality view. The generative model in your Select AI profile uses those documents to write an answer. You will register the function as a tool and instruct an agent to use it. Then you will inspect the history to see which documents supported the response.

First, configure the OCI credential and Select AI profile in your tenancy. Check model availability in your region and compartment before choosing the profile's generative model.

Estimated Time: 30 minutes

### Objectives

- Configure an OCI Generative AI profile for Select AI.
- Expose semantic search over `MOVIES_DV` as an agent tool.
- Create an agent, task, and team that use the tool.
- Ask movie questions and trace the answers back to retrieved documents.

### Prerequisites

- A paid OCI tenancy with access to OCI Generative AI.
- Completed Labs 1 through 4, including the E5-base JSON embeddings, their function-based HNSW index, and `MOVIES_DV`.
- A database with Select AI Agent available and permission to create PL/SQL functions.
- Access to an OCI API signing key and a compartment with an approved Generative AI chat model.

If your administrator has already prepared a profile, use its name wherever `OCI_AI_PROFILE` appears and continue at Task 1, Step 5.

## Task 1: Configure Select AI in your tenancy

1. Confirm the Select AI package privileges (optional when running as `ADMIN`).

    If you are connected as `ADMIN`, continue at Step 2. For another workshop user, ask your database administrator to grant any missing package privileges to that schema. The administrator runs these statements:

    ```sql
    <copy>
    GRANT EXECUTE ON DBMS_CLOUD TO <WORKSHOP_USER>;
    GRANT EXECUTE ON DBMS_CLOUD_AI TO <WORKSHOP_USER>;
    GRANT EXECUTE ON DBMS_CLOUD_AI_AGENT TO <WORKSHOP_USER>;
    </copy>
    ```

2. Create an OCI API signing-key credential if `OCI_GENAI_CREDS` does not already exist.

    Replace the placeholders with your OCI user OCID, tenancy OCID, API signing private key, and key fingerprint. Use a private key without a passphrase. Provide the key body on one line, without the PEM `BEGIN` and `END` lines. Retain any trailing `=` padding in the key body. Keep the real values out of shared workshop files.

    ```sql
    <copy>
    BEGIN
      DBMS_CLOUD.CREATE_CREDENTIAL(
        credential_name => 'OCI_GENAI_CREDS',
        user_ocid       => '<OCI_USER_OCID>',
        tenancy_ocid    => '<OCI_TENANCY_OCID>',
        private_key     => '<OCI_PRIVATE_KEY>',
        fingerprint     => '<OCI_KEY_FINGERPRINT>'
      );
    END;
    /
    </copy>
    ```

3. Check which OCI Generative AI chat models are available for your region and compartment.

    In the OCI Console, select your region and open **Analytics & AI** > **Generative AI**. Select your compartment and open **Playground** > **Chat**. Check the model list. Availability depends on the region, compartment, and tenancy access. The preferred models for this workshop are:

    - `xai.grok-4.7`
    - `google.gemini-2.5-pro`

    Choose an available preferred model that supports tool calling for Select AI Agent. See Oracle's [Playground instructions](https://docs.oracle.com/en-us/iaas/Content/generative-ai/use-playground-chat.htm) and [model availability by region](https://docs.oracle.com/en-us/iaas/Content/generative-ai/model-endpoint-regions.htm). If neither preferred model is listed, ask your administrator which available model to use.

4. Create the OCI Generative AI profile used by the movie agent.

    Replace the placeholders before running the block:

    | Placeholder | Value |
    | --- | --- |
    | `<OCI_GENERATIVE_AI_MODEL>` | Exact model identifier confirmed in the Playground. |
    | `<OCI_REGION>` | OCI region containing the available model. |
    | `<OCI_COMPARTMENT_OCID>` | Compartment where you can use the model. |
    | `<WORKSHOP_SCHEMA>` | Database schema containing `MOVIES_DV`. |
    | `<OCI_GENERATIVE_AI_ENDPOINT>` | Generative AI inference endpoint for your region. |

    The `provider_endpoint` attribute is optional for the default public endpoint. Supply your regional endpoint or remove that attribute.

    The `object_list` identifies `MOVIES_DV` as database context for SQL generation. Database privileges control access to the data. The view exposes relational movie fields at the top level and JSON attributes under `movie`. The E5-base vector is nested at `$.movie.embedding_e5_base`.

    ```sql
    <copy>
    BEGIN
      DBMS_CLOUD_AI.CREATE_PROFILE(
        profile_name => 'OCI_AI_PROFILE',
        attributes   => '{
          "provider": "oci",
          "provider_endpoint": "<OCI_GENERATIVE_AI_ENDPOINT>",
          "credential_name": "OCI_GENAI_CREDS",
          "region": "<OCI_REGION>",
          "model": "<OCI_GENERATIVE_AI_MODEL>",
          "conversation": "true",
          "comments": true,
          "oci_compartment_id": "<OCI_COMPARTMENT_OCID>",
          "object_list": [
            {"owner": "<WORKSHOP_SCHEMA>", "name": "MOVIES_DV"}
          ],
          "annotations": true,
          "temperature": 0.4,
          "additional_instructions": "MOVIES_DV contains top-level movie_id, title, and year, with summary, genre, and crew under movie. The movie.embedding_e5_base property is a retrieval vector; do not describe or return vector values."
        }'
      );
    END;
    /
    </copy>
    ```

    For OCI Generative AI on Autonomous Database, a network ACL grant is not required. See [Oracle's Select AI profile guidance](https://docs.oracle.com/en/database/oracle/oracle-database/26/selai/manage-ai-profiles.html). This standard on-demand model-name configuration omits `oci_apiformat`. Use that attribute only if your selected OCI chat model or endpoint requires it.

5. Set the profile for the current session and test that Select AI can call its configured generative model.

    ```sql
    <copy>
    EXEC DBMS_CLOUD_AI.SET_PROFILE('OCI_AI_PROFILE');

    SELECT AI "Tell me about movies with superheroes saving others";
    </copy>
    ```

    Continue when you receive a response. This confirms that the profile works before you build the custom movie-search tool. In Task 4, you will send a question through the agent and inspect its tool calls. If the check fails, ask your administrator to verify the endpoint, credential, model availability, compartment, and required privileges.

## Task 2: Create the movie-search tool

1. Create a function that embeds a movie question with E5-base and searches the duality view.

    The function searches `$.movie.embedding_e5_base`, which maps to the E5-base vector inside `MOVIES.DATA`. It returns up to five documents containing the relational movie fields and JSON attributes. `JSON_TRANSFORM` removes the embedding from each returned document, keeping vector values out of the agent's context.

    ```sql
    <copy>
    CREATE OR REPLACE FUNCTION search_movies (
      p_query IN CLOB
    ) RETURN CLOB
    AUTHID DEFINER
    IS
      l_context CLOB;
    BEGIN
      DBMS_LOB.CREATETEMPORARY(l_context, TRUE);

      FOR movie_row IN (
        SELECT JSON_SERIALIZE(
                 JSON_TRANSFORM(
                   m.data,
                   REMOVE '$.movie.embedding_e5_base'
                 ) RETURNING CLOB
               ) AS movie_document
        FROM movies_dv m
        ORDER BY VECTOR_DISTANCE(
                   JSON_VALUE(
                     m.data,
                     '$.movie.embedding_e5_base'
                     RETURNING VECTOR
                   ),
                   VECTOR_EMBEDDING(
                     MULTILINGUAL_E5_BASE
                     USING p_query AS data
                   ),
                   COSINE
                 )
        FETCH APPROX FIRST 5 ROWS ONLY
        WITH TARGET ACCURACY 90
      ) LOOP
        DBMS_LOB.APPEND(l_context, movie_row.movie_document);
        DBMS_LOB.WRITEAPPEND(l_context, 1, CHR(10));
      END LOOP;

      RETURN l_context;
    END;
    /
    </copy>
    ```

2. Register the function as a Select AI Agent tool.

    Registering `SEARCH_MOVIES` makes it available to the agent as `MOVIE_SEARCH_TOOL`. The instruction describes when to use it and tells the agent to pass the complete movie request to `p_query`.

    ```sql
    <copy>
    BEGIN
      DBMS_CLOUD_AI_AGENT.CREATE_TOOL(
        tool_name   => 'MOVIE_SEARCH_TOOL',
        attributes  => '{
          "instruction": "Retrieve the five most relevant movie documents from MOVIES_DV. Pass the complete natural-language movie request in the p_query argument.",
          "function": "SEARCH_MOVIES"
        }',
        description => 'Semantic movie retrieval over the MOVIES_DV duality view.'
      );
    END;
    /
    </copy>
    ```

3. Inspect the registered tool before the agent uses it.

    Check that the tool definition includes `P_QUERY` in its input schema. The agent passes the movie question through this argument.

    ```sql
    <copy>
    SELECT DBMS_CLOUD_AI_AGENT.DESCRIBE_TOOL(
             tool_name => 'MOVIE_SEARCH_TOOL'
           ) AS tool_definition
    FROM dual;
    </copy>
    ```

## Task 3: Create the movie agent and team

The agent defines the assistant's role. The task tells it how to answer, and the team connects the two. This lab uses one agent and one task.

1. Create an agent that uses the Select AI profile and bases its answers on retrieved movie documents.

    ```sql
    <copy>
    BEGIN
      DBMS_CLOUD_AI_AGENT.CREATE_AGENT(
        agent_name  => 'MOVIE_ANALYST',
        attributes  => '{
          "profile_name": "OCI_AI_PROFILE",
          "role": "You are a movie search assistant. Use MOVIE_SEARCH_TOOL to ground every movie fact. Do not invent titles, years, genres, or subjects. If the retrieved documents do not answer the question, say that no matching movie was found."
        }',
        description => 'Answers movie questions using semantic retrieval from MOVIES_DV.'
      );
    END;
    /
    </copy>
    ```

2. Create a task that calls the retrieval tool before writing the answer.

    ```sql
    <copy>
    BEGIN
      DBMS_CLOUD_AI_AGENT.CREATE_TASK(
        task_name  => 'ANSWER_MOVIE_TASK',
        attributes => '{
          "instruction": "Answer the user movie question: {query}. First call MOVIE_SEARCH_TOOL with p_query set to the complete user question. Use only the returned movie documents as factual context. State the best matching title and briefly explain why it matches. If no movie is relevant, say that no matching movie was found.",
          "tools": ["MOVIE_SEARCH_TOOL"],
          "enable_human_tool": "false"
        }'
      );
    END;
    /
    </copy>
    ```

3. Create a sequential team that assigns the task to the movie agent.

    ```sql
    <copy>
    BEGIN
      DBMS_CLOUD_AI_AGENT.CREATE_TEAM(
        team_name  => 'MOVIE_AGENT_TEAM',
        attributes => '{
          "agents": [
            {"name": "MOVIE_ANALYST", "task": "ANSWER_MOVIE_TASK"}
          ],
          "process": "sequential"
        }'
      );
    END;
    /
    </copy>
    ```

4. Confirm that the team appears in the team list.

    ```sql
    <copy>
    SELECT DBMS_CLOUD_AI_AGENT.LIST_TEAMS() AS teams
    FROM dual;
    </copy>
    ```

## Task 4: Ask the movie agent

1. Set the agent team and ask a natural-language question with Select AI.

    The `AGENT` action sends the question to the team you selected with `SET_TEAM`. The task instructs the agent to call `MOVIE_SEARCH_TOOL` and answer using the returned movie documents.

    ```sql
    <copy>
    EXEC DBMS_CLOUD_AI_AGENT.SET_TEAM('MOVIE_AGENT_TEAM');

    SELECT AI AGENT "Tell me about movies with superheroes saving others";
    </copy>
    ```

    Check that the answer names a retrieved movie and explains why it fits the question. You will inspect the supporting documents in Task 5. Rankings and wording can vary with the embedding and generative models.

    If the tool retrieves `The Avengers`, an answer might read:

    ```text
    The Avengers (2012) is a match. A team of superheroes works together
    to protect others from an alien invasion.
    ```

## Task 5: See the movie agent in action

1. Ask the agent questions that require semantic retrieval rather than an exact title match.

    Run each query separately after setting the team in Task 4. Observe how the same `MOVIE_SEARCH_TOOL` handles different natural-language requests.

    ```sql
    <copy>
    SELECT AI AGENT "Which movie is about a rescue mission during an invasion?";
    </copy>
    ```

    ```sql
    <copy>
    SELECT AI AGENT "Which movie features a group of heroes working together against an alien threat?";
    </copy>
    ```

    Compare the recommendations. Does each answer reflect the theme of its question? The next step lets you check the movie documents the tool actually returned.

2. Inspect the tool history to confirm that the agent called your retrieval tool.

    ```sql
    <copy>
    SELECT team_exec_id,
           tool_name,
           agent_name,
           task_name,
           task_order,
           start_date,
           end_date,
           input,
           output
    FROM user_ai_agent_tool_history
    WHERE tool_name = 'MOVIE_SEARCH_TOOL'
    ORDER BY start_date DESC
    FETCH FIRST 5 ROWS ONLY;
    </copy>
    ```

    Find the tool call for your latest question. `INPUT` shows the value passed to `p_query`; `OUTPUT` contains the retrieved movie JSON. Compare those documents with the answer. Note the `TEAM_EXEC_ID` to find the same run in the next step. Without a corresponding tool call, the history does not confirm that the agent used your retrieval tool.

3. Inspect the team and task history for the same runs.

    ```sql
    <copy>
    SELECT team_exec_id,
           team_name,
           start_date,
           end_date,
           state
    FROM user_ai_agent_team_history
    WHERE team_name = 'MOVIE_AGENT_TEAM'
    ORDER BY start_date DESC
    FETCH FIRST 5 ROWS ONLY;
    </copy>
    ```

    ```sql
    <copy>
    SELECT team_exec_id,
           agent_name,
           task_name,
           task_order,
           state,
           result
    FROM user_ai_agent_task_history
    WHERE task_name = 'ANSWER_MOVIE_TASK'
    ORDER BY start_date DESC
    FETCH FIRST 5 ROWS ONLY;
    </copy>
    ```

    Match the `TEAM_EXEC_ID` across the three views. Look for a `SUCCEEDED` state, a call to `MOVIE_SEARCH_TOOL`, and an answer supported by the tool output. These records trace the question through the team, search function, and final response.

You have built a movie assistant over the hybrid movie table. The duality view combines relational movie fields with JSON attributes and the E5-base retrieval vector. The tool searches that view and passes movie facts to the agent without exposing the embedding.

## Learn More

- [Select AI Agent concepts](https://docs.oracle.com/en-us/iaas/autonomous-database-serverless/doc/select-ai-agents-concepts.html)
- [DBMS_CLOUD_AI_AGENT package reference](https://docs.oracle.com/en-us/iaas/autonomous-database-serverless/doc/dbms-cloud-ai-agent-package.html)
- [Agent execution history views](https://docs.oracle.com/en/cloud/paas/autonomous-database/serverless/adbsb/dbms-cloud-ai-agent-views-history.html)

## Acknowledgements

* **Author** - Gael Palomino
* **Last Updated By/Date** - Gael Palomino, December 2026
