import "dotenv/config";
import { run, MemorySession } from "@openai/agents";
import * as readline from "readline/promises";
import { guardrailAgent } from "./guardrail/agent.js";
import { chatAgent } from "./chat/agent.js";
import { SubTopicAgent } from "./subtopic/agent.js";
import { createQuestionGenerationAgent, chunkSubtopics } from "./generation/agent.js";

async function main() {
    const memory = new MemorySession();
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
    });

    console.log("Chat Agent CLI test started. Type 'exit' to quit.");

    while (true) {
        const input = await rl.question("> ");
        if (input.toLowerCase() === "exit" || input.toLowerCase() === "quit") {
            break;
        }
        if (!input.trim()) continue;

        // Run guardrail agent with full history context
        console.log("Checking guardrail...");
        const history = await memory.getItems();
        const guardrailInput = [...history, { role: "user", content: input }];
        const guardrailResult = await run(guardrailAgent, guardrailInput);
        const guardrailData = guardrailResult.finalOutput;

        if (!guardrailData.isValid) {
            console.log(`[Blocked]: ${guardrailData.reason || "Invalid request"}\n`);
            continue;
        }

        // Run Chat Agent with session memory
        console.log("Processing request...");
        const result = await run(chatAgent, input, { session: memory });

        console.log("\n[Chat Agent]:\n");
        console.log(result.finalOutput);
        console.log("\n-------------------------\n");

        let chatAgentOutput = result.finalOutput;
        let isConfirmed = false;

        if (typeof chatAgentOutput === "string") {
            try {
                // Try to parse it directly or extract from markdown block
                const jsonMatch = chatAgentOutput.match(/```(?:json)?\n([\s\S]*?)\n```/);
                const jsonStr = jsonMatch ? jsonMatch[1] : chatAgentOutput;
                const parsed = JSON.parse(jsonStr);
                chatAgentOutput = parsed;
                isConfirmed = parsed.isConfirmed === true;
            } catch (e) {
                // Normal conversational text, not confirmed yet
            }
        } else if (chatAgentOutput && typeof chatAgentOutput === "object") {
            isConfirmed = chatAgentOutput.isConfirmed === true;
        }

        if (isConfirmed) {
            console.log("\n[Exam Confirmed! Running SubTopic Agent...]\n");

            const orgConfig = {
                examType: "Competitive",
                allowedSubjects: ["Physics", "Chemistry", "Mathematics", "Biology", "Computer Science"]
            };

            // The LLM sometimes nests the output under an "exam" property
            const examData = chatAgentOutput.exam || chatAgentOutput;

            if (examData.sections && Array.isArray(examData.sections)) {
                console.log(`Passing to SubTopic Agent for ${examData.sections.length} sections in parallel...`);

                const promises = examData.sections.map(async (section: any) => {
                    // LLM might use 'number' instead of 'count' despite the schema
                    const questionCount = section.questions.reduce((sum: number, q: any) => sum + (q.count || q.number || 0), 0);

                    const subTopicInput = {
                        subject: examData.subject,
                        difficulty: examData.difficulty,
                        specialInstructions: examData.specialInstructions,
                        sections: [section], // Pass only the current section
                        questionCount: questionCount,
                        orgConfig: orgConfig
                    };

                    const subTopicResult = await run(SubTopicAgent, JSON.stringify(subTopicInput));

                    let subTopicOutput = subTopicResult.finalOutput;

                    return {
                        sectionName: section.name,
                        result: subTopicOutput
                    };
                });

                const results = await Promise.all(promises);

                console.log("\n[SubTopic Agent Output]:\n");
                console.log(JSON.stringify(results, null, 2));
                console.log("\n-------------------------\n");

                console.log("Generating Questions in parallel chunks...");

                const allGeneratedQuestions: any[] = [];
                const generationPromises: Promise<void>[] = [];

                for (const sectionResult of results) {
                    const sectionName = sectionResult.sectionName;
                    const subtopics = sectionResult.result.subtopics || [];
                    
                    const originalSection = examData.sections.find((s: any) => s.name === sectionName);
                    const sectionQuestionConfig = originalSection ? originalSection.questions : [];

                    const chunks = chunkSubtopics(subtopics, 15);

                    for (const [index, chunk] of chunks.entries()) {
                        const generationInput = {
                            examTitle: examData.title,
                            subject: examData.subject,
                            subtopics: chunk,
                            sectionQuestionConfig: sectionQuestionConfig,
                            specialInstructions: examData.specialInstructions
                        };

                        const promise = (async () => {
                            const chunkQuestionCount = chunk.reduce((sum: number, s: any) => sum + s.questionCount, 0);
                            console.log(`[Section: ${sectionName}] Running Generation Agent for chunk ${index + 1}/${chunks.length} (${chunkQuestionCount} questions)`);
                            
                            try {
                                const genAgent = await createQuestionGenerationAgent("test_org", orgConfig.examType, examData.subject);
                                const genResult = await run(genAgent, JSON.stringify(generationInput));
                                
                                const generatedData = genResult.finalOutput;
                                if (generatedData && generatedData.questions) {
                                    allGeneratedQuestions.push(...generatedData.questions);
                                }
                            } catch (err) {
                                console.error(`[Section: ${sectionName}] Error generating questions for chunk ${index + 1}:`, err);
                            }
                        })();
                        generationPromises.push(promise);
                    }
                }

                await Promise.all(generationPromises);

                console.log("\n[All Generated Questions]:\n");
                console.log(JSON.stringify(allGeneratedQuestions, null, 2));
                console.log(`\nTotal questions generated: ${allGeneratedQuestions.length}`);
                console.log("\n-------------------------\n");

            } else {
                console.log("No sections found in exam structure to process.");
            }

            // Optionally break here or continue
        }
    }

    rl.close();
}

main().catch(console.error);
